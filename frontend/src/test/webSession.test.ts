import { monitorSession } from '../shared/auth/sessionMonitor';
import { expect, it, vi } from 'vitest';
import { authApi, enableBrowserSession } from '../shared/api/authApi';
import { restoreSession } from '../shared/api/httpClient';
import { sessionStore } from '../shared/auth/sessionStore';

const response = () => Response.json({
  sessionId: 'session', accessToken: 'access', tokenType: 'Bearer', expiresIn: 900,
});

it('Web giriş, F5, bekleyen tek yenileme ve çıkış', async () => {
  enableBrowserSession();
  const fetchMock = vi.fn().mockResolvedValueOnce(response()).mockResolvedValueOnce(response())
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);
  await authApi.login({ email: 'test@example.test', password: 'example' });
  expect(sessionStore.getSession()?.refreshToken).toBeUndefined();
  sessionStore.clear();
  await Promise.all([restoreSession(), restoreSession()]);
  expect(sessionStore.getSession()?.accessToken).toBe('access');
  await authApi.logout();
  expect(sessionStore.getSession()).toBeNull();
  expect(await restoreSession()).toBeNull();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
    ['login', 'refresh', 'logout', 'refresh'].map(x => '/api/auth/web/' + x));
  for (const [, init] of fetchMock.mock.calls) {
    expect(init.credentials).toBe('same-origin');
    expect(init.headers.get('X-AuthLab-Web')).toBe('1');
    expect(init.body ?? '').not.toContain('refreshToken');
  }
});

it('Başarısız çıkış oturumu kapatmış gibi davranmaz', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error()));
  await restoreSession();
  await expect(authApi.logout()).rejects.toBeDefined();
  expect(sessionStore.getSession()?.sessionId).toBe('session');
});

it('Panel yeni sekmede oturumu çerezle yükler, iptalde açık ekranı kapatır', async () => {
  sessionStore.clear();
  const fetchMock = vi.fn().mockResolvedValueOnce(response())
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);
  await restoreSession();
  expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/web/refresh');
  vi.useFakeTimers();
  const stop = monitorSession();
  try {
    await vi.advanceTimersByTimeAsync(10000);
    expect(sessionStore.getSession()?.sessionId).toBe('session');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/auth/web/status');
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionStore.getSession()).toBeNull();
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it.each([
  ['suspended', 'error', 'Hesabınız askıya alındı.'],
  ['role_changed', 'warning', 'Yetkileriniz güncellendi. Lütfen tekrar giriş yapın.'],
  ['admin_revoked', 'warning', 'Oturumunuz yönetici tarafından sonlandırıldı.'],
  [
    'session_replaced',
    'warning',
    'Bu tarayıcıda yeni bir oturum açıldığı için bu sekmedeki oturum kapatıldı.',
  ],
  ['self_logout', 'info', 'Oturumunuz güvenli şekilde kapatıldı.'],
] as const)('monitorSession %s nedenini doğru Türkçe bildirimle saklar', async (reason, tone, expectedText) => {
  sessionStore.clearWithNotice(null);
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(Response.json({ error: 'SessionEnded', reason }, { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);

  await restoreSession();
  vi.useFakeTimers();
  const stop = monitorSession();
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionStore.getSession()).toBeNull();
    expect(sessionStore.consumeEndNotice()).toEqual({ tone, text: expectedText });
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('monitorSession boş 401 yanıtında sessiz düşmek yerine genel oturum sona erdi mesajı bırakır', async () => {
  sessionStore.clearWithNotice(null);
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);

  await restoreSession();
  vi.useFakeTimers();
  const stop = monitorSession();
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionStore.getSession()).toBeNull();
    expect(sessionStore.consumeEndNotice()).toEqual({
      tone: 'info',
      text: 'Oturumunuz sona erdi. Lütfen tekrar giriş yapın.',
    });
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('monitorSession arka plandaki açık sekmede 20 saniyede bir çevrimiçi nabzı gönderir', async () => {
  sessionStore.clearWithNotice(null);
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(response())
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);

  await restoreSession();
  const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  vi.useFakeTimers();
  const stop = monitorSession();
  try {
    await vi.advanceTimersByTimeAsync(15000);
    expect(fetchMock).toHaveBeenCalledTimes(1); // yalnızca ilk restoreSession
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/auth/web/status');
  } finally {
    stop();
    vi.useRealTimers();
    if (originalHidden) {
      Object.defineProperty(document, 'hidden', originalHidden);
    } else {
      delete (document as { hidden?: boolean }).hidden;
    }
  }
});
