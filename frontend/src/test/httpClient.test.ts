import { describe, expect, it, vi } from 'vitest';
import { authApi } from '../shared/api/authApi';
import { AuthLabApiError, mapHttpError } from '../shared/api/errorMapper';
import { apiRequest } from '../shared/api/httpClient';
import { sessionStore } from '../shared/auth/sessionStore';

function jsonResponse(body: unknown, status: number, headers?: Record<string, string>): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
  });
}

describe('HTTP istemcisi, hata eşleme ve oturum kuralları', () => {
  it('204 No Content yanıtında JSON okumaya çalışmaz ve başarıyla tamamlar', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      authApi.confirmEmail({ email: 'test@example.test', code: '  abcDEF123  ' }),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'test@example.test',
      code: 'abcDEF123',
    });
  });

  it('400 hata biçimlerinin tamamını Türkçeleştirir', () => {
    const identityErrors = mapHttpError(400, {
      errors: ['PasswordRequiresUpper', 'PasswordRequiresNonAlphanumeric'],
    });
    expect(identityErrors.kind).toBe('validation');
    expect(identityErrors.message).toContain('büyük harf');
    expect(identityErrors.message).toContain('özel karakter');

    const problemDetails = mapHttpError(400, {
      errors: {
        Email: ['The Email field is not a valid e-mail address.'],
        DisplayName: ['The DisplayName field is required.'],
      },
    });
    expect(problemDetails.fieldErrors?.['email']).toContain('e-posta');
    expect(problemDetails.fieldErrors?.['displayName']).toContain('zorunludur');

    const singleCode = mapHttpError(400, { error: 'InvalidOrExpiredConfirmationCode' });
    expect(singleCode.code).toBe('InvalidOrExpiredConfirmationCode');
    expect(singleCode.message).toContain('geçersiz veya süresi dolmuş');
  });

  it('403 CaptchaRequired durumunu normal 403 yetki hatasından önce işler', () => {
    const err = mapHttpError(403, { error: 'CaptchaRequired', action: 'login' });
    expect(err.kind).toBe('captcha_required');
    expect(err.captchaAction).toBe('login');

    const normalForbidden = mapHttpError(403, null, { isAdmin: true });
    expect(normalForbidden.kind).toBe('forbidden');
    expect(normalForbidden.message).toContain('yetkin yok');
  });

  it('409 AdminLimitReached ve 429 bekleme hatalarını doğru ayırır', () => {
    const limitErr = mapHttpError(409, { error: 'AdminLimitReached', limit: 10 }, { isAdmin: true });
    expect(limitErr.kind).toBe('admin_limit_reached');
    expect(limitErr.adminLimit).toBe(10);
    expect(limitErr.message).toContain('10');

    const rateErr = mapHttpError(429, null, { retryAfterHeader: '45' });
    expect(rateErr.kind).toBe('rate_limited');
    expect(rateErr.retryAfterSeconds).toBe(45);
    expect(rateErr.message).toContain('45 saniye');
  });

  it('Yanlış giriş için kısa tek genel metin döndürür; CAPTCHA ve 429 ayrı kalır', () => {
    const loginErr = mapHttpError(401, { error: 'InvalidCredentialsOrAccountUnavailable' });
    expect(loginErr.kind).toBe('unauthorized');
    expect(loginErr.message).toBe('Giriş yapılamadı. Bilgilerini kontrol et.');
    expect(loginErr.message).not.toMatch(/doğrulanmamış|kilitli/i);

    const captchaErr = mapHttpError(403, { error: 'CaptchaRequired', action: 'login' });
    expect(captchaErr.kind).toBe('captcha_required');
    expect(captchaErr.message).toContain('Turnstile');
    expect(captchaErr.message).not.toBe(loginErr.message);

    const rateErr = mapHttpError(429, null, { retryAfterHeader: '30' });
    expect(rateErr.kind).toBe('rate_limited');
    expect(rateErr.retryAfterSeconds).toBe(30);
    expect(rateErr.message).toContain('30 saniye');
    expect(rateErr.message).not.toBe(loginErr.message);
  });

  it('Giriş hatasında eski oturum verisini temizler ve otomatik tekrar yapmaz', async () => {
    sessionStore.setTokens({
      accessToken: 'old-access',
      refreshToken: 'old-refresh-token-43-characters-placeholder',
      expiresIn: 900,
      tokenType: 'Bearer',
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'InvalidCredentialsOrAccountUnavailable' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const error = await authApi
      .login({ email: 'user@example.test', password: 'WrongPassword1!' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AuthLabApiError);
    expect(error).toMatchObject({
      kind: 'unauthorized',
      status: 401,
      code: 'InvalidCredentialsOrAccountUnavailable',
      message: 'Giriş yapılamadı. Bilgilerini kontrol et.',
    });

    expect(sessionStore.getSession()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('Eşzamanlı 401 alan üç GET isteği için yalnızca tek refresh çalıştırır ve iki tokeni birlikte değiştirir', async () => {
    sessionStore.setTokens({
      accessToken: 'expired-access',
      refreshToken: 'refresh_token_11111111111111111111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });

    let refreshCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');

      if (url === '/api/auth/refresh') {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse(
          {
            accessToken: 'fresh-access',
            refreshToken: 'refresh_token_22222222222222222222222222222',
            expiresIn: 900,
            tokenType: 'Bearer',
          },
          200,
        );
      }

      if (auth === 'Bearer expired-access') {
        return new Response(null, { status: 401 });
      }
      if (auth === 'Bearer fresh-access') {
        return jsonResponse({ ok: url }, 200);
      }
      return new Response(null, { status: 401 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.all([
      apiRequest<{ ok: string }>({ method: 'GET', url: '/api/admin/users?page=1', requiresAuth: true, isAdmin: true }),
      apiRequest<{ ok: string }>({ method: 'GET', url: '/api/admin/audit', requiresAuth: true, isAdmin: true }),
      apiRequest<{ ok: string }>({ method: 'GET', url: '/api/admin/admins', requiresAuth: true, isAdmin: true }),
    ]);

    expect(refreshCount).toBe(1);
    expect(results).toEqual([
      { ok: '/api/admin/users?page=1' },
      { ok: '/api/admin/audit' },
      { ok: '/api/admin/admins' },
    ]);
    expect(sessionStore.getSession()?.accessToken).toBe('fresh-access');
    expect(sessionStore.getSession()?.refreshToken).toBe(
      'refresh_token_22222222222222222222222222222',
    );
  });

  it('Başarısız yazma isteğini (POST/DELETE) otomatik tekrarlamaz', async () => {
    sessionStore.setTokens({
      accessToken: 'active-access',
      refreshToken: 'refresh_token_11111111111111111111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      authApi.changePassword({
        currentPassword: 'OldPassword123!',
        newPassword: 'NewPassword123!',
      }),
    ).rejects.toMatchObject({ kind: 'unauthorized', status: 401 });

    // Yalnızca tek çağrı; ne refresh ne de yazma tekrarı yapılır.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sessionStore.getSession()).toBeNull();
  });

  it('Parola değişikliği ve çıkışta yerel bellek oturumunu temizler', async () => {
    sessionStore.setTokens({
      accessToken: 'active-access',
      refreshToken: 'refresh_token_11111111111111111111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    await authApi.changePassword({
      currentPassword: 'OldPassword123!',
      newPassword: 'NewPassword123!',
    });
    expect(sessionStore.getSession()).toBeNull();

    sessionStore.setTokens({
      accessToken: 'active-access-2',
      refreshToken: 'refresh_token_22222222222222222222222222222',
      expiresIn: 900,
      tokenType: 'Bearer',
    });
    await authApi.logout();
    expect(sessionStore.getSession()).toBeNull();
  });

  it('Ağ hatasını belirgin Türkçe hata olarak döndürür', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(
      authApi.forgotPassword({ email: 'test@example.test' }),
    ).rejects.toMatchObject({ kind: 'network', status: 0 });
  });

  it('400 PasswordReused hatasını newPassword alanına ve kısa Türkçe mesaja eşler', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'PasswordReused' }, 400)),
    );

    await expect(
      authApi.resetPassword({
        email: 'test@example.test',
        code: 'valid-code',
        newPassword: 'TekrarParola!2026',
      }),
    ).rejects.toMatchObject({
      kind: 'validation',
      status: 400,
      code: 'PasswordReused',
      message: 'Mevcut parolanı veya önceki 2 parolanı tekrar kullanamazsın.',
      fieldErrors: {
        newPassword: 'Mevcut parolanı veya önceki 2 parolanı tekrar kullanamazsın.',
      },
    });
  });
});
