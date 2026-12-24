import { webLock } from '../api/httpClient';
import { appConfig } from '../config/env';
import {
  GENERIC_SESSION_ENDED_NOTICE,
  mapSessionEndReason,
  sessionStore,
} from './sessionStore';

const FOREGROUND_INTERVAL_MS = 5_000;
const BACKGROUND_INTERVAL_MS = 20_000;

export function monitorSession() {
  let busy = false;
  let lastCheckAtMs = Date.now();
  async function check(allowHidden = false) {
    const session = sessionStore.getSession();
    if (!session?.sessionId || busy) return;
    const now = Date.now();
    if (document.hidden) {
      if (!allowHidden || now - lastCheckAtMs < BACKGROUND_INTERVAL_MS - 500) return;
    }
    busy = true;
    lastCheckAtMs = now;
    try {
      await webLock(async () => {
        if (sessionStore.getSession() !== session) return;
        const response = await fetch(appConfig.authApiBase + '/web/status', {
          method: 'POST', headers: { 'X-AuthLab-Web': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: session.sessionId }),
          credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(4500),
        });
        if (response.status === 401 && sessionStore.getSession() === session) {
          let notice = null;
          try {
            const payload = (await response.json()) as { error?: unknown; reason?: unknown };
            if (payload?.error === 'SessionEnded') {
              notice = mapSessionEndReason(payload.reason);
            }
          } catch {
            // Boş 401 gövdesinde ek bildirim yoktur.
          }
          sessionStore.clearWithNotice(notice ?? GENERIC_SESSION_ENDED_NOTICE);
        }
      });
    } catch { /* A network failure does not imply revocation. */ }
    finally { busy = false; }
  }
  const onInterval = () => { void check(true); };
  const onForeground = () => { void check(false); };
  const timer = window.setInterval(onInterval, FOREGROUND_INTERVAL_MS);
  document.addEventListener('visibilitychange', onForeground);
  window.addEventListener('focus', onForeground);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onForeground);
    window.removeEventListener('focus', onForeground);
  };
}
