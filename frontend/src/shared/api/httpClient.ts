import { appConfig } from '../config/env';
import { mapSessionEndReason, sessionStore } from '../auth/sessionStore';
import type { MemorySession, SessionTokenResponse } from '../auth/types';
import { AuthLabApiError, mapHttpError, mapNetworkError } from './errorMapper';

export interface RequestOptions {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly url: string;
  readonly body?: unknown;
  readonly requiresAuth?: boolean;
  readonly web?: boolean;
  readonly isAdmin?: boolean;
  readonly turnstileToken?: string;
  readonly signal?: AbortSignal;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  // 204 No Content veya boş yanıtta JSON okumaya çalışma.
  if (response.status === 204 || response.status === 205) {
    return undefined;
  }
  const contentLength = response.headers.get('content-length');
  if (contentLength === '0') {
    return undefined;
  }
  const text = await response.text();
  if (!text.trim()) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

async function rawFetch(options: RequestOptions, accessToken?: string): Promise<Response> {
  const headers = new Headers();
  if (options.web) headers.set('X-AuthLab-Web', '1');
  headers.set('Accept', 'application/json');

  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (options.turnstileToken) {
    headers.set('X-Turnstile-Token', options.turnstileToken);
  }

  try {
    return await fetch(options.url, {
      method: options.method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      credentials: options.web ? 'same-origin' : 'omit',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw mapNetworkError();
  }
}

// Serialize cookie rotation across tabs. SQL concurrency still protects older browsers.
export async function webLock<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return work();
  return await navigator.locks.request('authlab-session', work);
}

export function restoreSession() {
  return sessionStore.runSingleFlightRefresh(performRefreshRequest);
}

async function performRefreshRequest(current: MemorySession | null): Promise<SessionTokenResponse | null> {
  const refreshToken = current?.refreshToken;
  if (!refreshToken) {
    return webLock(async () => {
      const id = current?.sessionId;
      const expected = id ? '?expected=' + encodeURIComponent(id) : '';
      const response = await rawFetch({
        method: 'POST', url: appConfig.authApiBase + '/web/refresh' + expected, web: true,
      });
      if (response.status === 401) {
        const body = (await parseResponseBody(response)) as { error?: unknown; reason?: unknown } | undefined;
        if (body?.error === 'SessionEnded') {
          sessionStore.setEndNotice(mapSessionEndReason(body.reason));
        }
        return null;
      }
      if (!response.ok) throw mapHttpError(response.status, await parseResponseBody(response), {});
      const pair = await parseResponseBody(response) as SessionTokenResponse;
      if (!pair?.sessionId || !pair.accessToken || pair.refreshToken || !pair.expiresIn)
        throw new Error('Geçersiz oturum yanıtı');
      return pair;
    });
  }
  const response = await rawFetch({
    method: 'POST',
    url: `${appConfig.authApiBase}/refresh`,
    body: { refreshToken },
  });

  if (!response.ok) {
    return null;
  }

  const parsed = (await parseResponseBody(response)) as Partial<SessionTokenResponse> | undefined;
  if (
    !parsed ||
    typeof parsed.accessToken !== 'string' ||
    typeof parsed.refreshToken !== 'string' ||
    typeof parsed.expiresIn !== 'number'
  ) {
    return null;
  }

  return {
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    expiresIn: parsed.expiresIn,
    tokenType: typeof parsed.tokenType === 'string' ? parsed.tokenType : 'Bearer',
  };
}

function extractSessionEndNotice(body: unknown) {
  if (typeof body !== 'object' || body === null) return null;
  const payload = body as { error?: unknown; reason?: unknown };
  return payload.error === 'SessionEnded' ? mapSessionEndReason(payload.reason) : null;
}

export async function apiRequest<T>(options: RequestOptions): Promise<T> {
  const requiresAuth = options.requiresAuth === true;
  let initialSession = requiresAuth ? sessionStore.getSession() : null;

  if (initialSession?.sessionId && initialSession.expiresAtMs <= Date.now() + 5000) {
    initialSession = await restoreSession();
  }
  if (requiresAuth && !initialSession) {
    throw mapHttpError(401, null, { ...(options.isAdmin !== undefined ? { isAdmin: options.isAdmin } : {}) });
  }

  let response = await rawFetch(options, initialSession?.accessToken);

  /**
   * Kural:
   * - Aynı anda tek refresh çalıştır, dönen iki belirteci birlikte değiştir.
   * - Login, refresh ve başarısız yazma istekleri (POST/DELETE) için otomatik tekrar yapma.
   * - Yalnızca kimlik doğrulamalı GET istekleri 401 aldığında bir kez single-flight refresh ile yenilenir.
   */
  if (requiresAuth && options.method === 'GET' && response.status === 401 && initialSession) {
    const initialBody = await parseResponseBody(response);
    const initialNotice = extractSessionEndNotice(initialBody);
    if (initialNotice) {
      sessionStore.clearWithNotice(initialNotice);
      throw mapHttpError(401, initialBody, {
        ...(options.isAdmin !== undefined ? { isAdmin: options.isAdmin } : {}),
        retryAfterHeader: response.headers.get('Retry-After'),
        sessionNotice: initialNotice,
      });
    }
    const refreshed = sessionStore.getSession() === initialSession ? await restoreSession() : null;
    if (!refreshed) {
      const storeNotice = sessionStore.peekEndNotice() ?? undefined;
      throw mapHttpError(401, initialBody, {
        ...(options.isAdmin !== undefined ? { isAdmin: options.isAdmin } : {}),
        retryAfterHeader: response.headers.get('Retry-After'),
        ...(storeNotice !== undefined ? { sessionNotice: storeNotice } : {}),
      });
    }
    response = await rawFetch(options, refreshed.accessToken);
  }

  const data = await parseResponseBody(response);

  if (!response.ok) {
    let endNotice = undefined;
    if (requiresAuth && response.status === 401) {
      const parsedNotice = extractSessionEndNotice(data);
      if (parsedNotice) {
        sessionStore.clearWithNotice(parsedNotice);
        endNotice = parsedNotice;
      } else {
        sessionStore.clear();
      }
    }
    throw mapHttpError(response.status, data, {
      ...(options.isAdmin !== undefined ? { isAdmin: options.isAdmin } : {}),
      retryAfterHeader: response.headers.get('Retry-After'),
      ...(endNotice !== undefined ? { sessionNotice: endNotice } : {}),
    });
  }

  return data as T;
}

export function isApiError(error: unknown): error is AuthLabApiError {
  return error instanceof AuthLabApiError;
}
