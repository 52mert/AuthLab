import { useSyncExternalStore } from 'react';
import type { MemorySession, SessionNotice, SessionTokenResponse } from './types';

export const GENERIC_SESSION_ENDED_NOTICE: SessionNotice = {
  tone: 'info',
  text: 'Oturumunuz sona erdi. Lütfen tekrar giriş yapın.',
};

export function mapSessionEndReason(reason: unknown): SessionNotice | null {
  switch (reason) {
    case 'suspended':
      return { tone: 'error', text: 'Hesabınız askıya alındı.' };
    case 'role_changed':
      return { tone: 'warning', text: 'Yetkileriniz güncellendi. Lütfen tekrar giriş yapın.' };
    case 'admin_revoked':
      return { tone: 'warning', text: 'Oturumunuz yönetici tarafından sonlandırıldı.' };
    case 'session_replaced':
      return {
        tone: 'warning',
        text: 'Bu tarayıcıda yeni bir oturum açıldığı için bu sekmedeki oturum kapatıldı.',
      };
    case 'self_logout':
      return { tone: 'info', text: 'Oturumunuz güvenli şekilde kapatıldı.' };
    default:
      return null;
  }
}

type Listener = () => void;

// Web oturumunda yalnızca erişim belirteci ve oturum kimliği bellekte kalır.
class SessionStore {
  private session: MemorySession | null = null;
  private endNotice: SessionNotice | null = null;
  private listeners = new Set<Listener>();
  private inFlightRefresh: Promise<MemorySession | null> | null = null;

  getSession = (): MemorySession | null => this.session;

  setTokens(pair: SessionTokenResponse, nowMs: number = Date.now()): MemorySession {
    const next: MemorySession = {
      accessToken: pair.accessToken,
      ...(pair.sessionId ? { sessionId: pair.sessionId } : { refreshToken: pair.refreshToken }),
      expiresIn: pair.expiresIn,
      tokenType: pair.tokenType || 'Bearer',
      issuedAtMs: nowMs,
      expiresAtMs: nowMs + Math.max(0, pair.expiresIn) * 1000,
    };
    this.session = next;
    this.endNotice = null;
    this.emit();
    return next;
  }

  setEndNotice(notice: SessionNotice | null): void {
    this.endNotice = notice;
  }

  peekEndNotice(): SessionNotice | null {
    return this.endNotice;
  }

  consumeEndNotice(): SessionNotice | null {
    const notice = this.endNotice;
    this.endNotice = null;
    return notice;
  }

  clearWithNotice(notice: SessionNotice | null): void {
    this.endNotice = notice;
    this.clear();
  }

  clear(): void {
    const hadSession = this.session !== null;
    this.session = null;
    if (hadSession) {
      this.emit();
    }
  }

  /**
   * Aynı anda yalnızca tek bir refresh çağrısı çalışmasını garanti eder.
   * Eşzamanlı gelen tüm çağrılar aynı Promise'i bekler.
   */
  runSingleFlightRefresh(
    executor: (current: MemorySession | null) => Promise<SessionTokenResponse | null>,
  ): Promise<MemorySession | null> {
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    const current = this.session;

    const promise = (async (): Promise<MemorySession | null> => {
      try {
        const nextPair = await executor(current);
        if (this.session !== current) return null;
        if (!nextPair || !nextPair.accessToken || (!nextPair.refreshToken && !nextPair.sessionId)) {
          this.clear();
          return null;
        }
        // Dönen iki belirteç birlikte ve atomik olarak değiştirilir.
        return this.setTokens(nextPair);
      } catch (err) {
        if (current === null) throw err;
        if (this.session === current) this.clear();
        return null;
      } finally {
        this.inFlightRefresh = null;
      }
    })();

    this.inFlightRefresh = promise;
    return promise;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const sessionStore = new SessionStore();

export function useMemorySession(): MemorySession | null {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.getSession, () => null);
}
