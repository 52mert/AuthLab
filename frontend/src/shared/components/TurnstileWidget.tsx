import { useEffect, useRef, useState } from 'react';
import { appConfig } from '../config/env';
import type { TurnstileAction } from '../auth/types';
import { AlertBanner } from './AlertBanner';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: TurnstileAction;
      theme?: 'dark' | 'light' | 'auto';
      language?: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let scriptLoadPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Tarayıcı ortamı gerekli.'));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );

    const onReady = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        scriptLoadPromise = null;
        reject(new Error('Turnstile API yüklenemedi.'));
      }
    };

    const onError = () => {
      scriptLoadPromise = null;
      reject(new Error('Turnstile betiği indirilemedi.'));
    };

    if (existing) {
      existing.addEventListener('load', onReady, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onError, { once: true });
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export interface TurnstileWidgetProps {
  readonly action: TurnstileAction;
  readonly active: boolean;
  readonly resetCounter: number;
  readonly onTokenChange: (token: string | null) => void;
  readonly siteKey?: string | null;
}

export function TurnstileWidget({
  action,
  active,
  resetCounter,
  onTokenChange,
  siteKey = appConfig.turnstileSiteKey,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const callbackRef = useRef(onTokenChange);
  callbackRef.current = onTokenChange;

  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !siteKey) {
      return;
    }

    let cancelled = false;
    setLoadError(null);

    loadTurnstileScript()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        if (widgetIdRef.current) {
          api.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme: 'dark',
          language: 'tr',
          callback: (token: string) => callbackRef.current(token),
          'expired-callback': () => callbackRef.current(null),
          'error-callback': () => {
            callbackRef.current(null);
            setLoadError('Güvenlik doğrulaması tamamlanamadı. Lütfen yeniden dene.');
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          callbackRef.current(null);
          setLoadError('Turnstile doğrulama bileşeni yüklenemedi. Ağ erişimini kontrol et.');
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Widget zaten DOM'dan kaldırılmış olabilir.
        }
        widgetIdRef.current = null;
      }
    };
  }, [active, siteKey, action]);

  useEffect(() => {
    if (resetCounter > 0 && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        callbackRef.current(null);
      } catch {
        // Yoksay.
      }
    }
  }, [resetCounter]);

  if (!active) {
    return null;
  }

  if (!siteKey) {
    return (
      <AlertBanner tone="warning" title="Turnstile yapılandırması eksik">
        Sunucu <code className="font-mono-code text-xs">{action}</code> işlemi için güvenlik
        doğrulaması istiyor ancak <code className="font-mono-code text-xs">VITE_TURNSTILE_SITE_KEY</code>{' '}
        tanımlanmamış.
      </AlertBanner>
    );
  }

  return (
    <div className="space-y-2" data-turnstile-action={action}>
      <p className="m-0 text-xs font-medium text-[var(--al-text-secondary)]">
        Güvenlik doğrulaması
      </p>
      <div
        ref={containerRef}
        className="min-h-[65px] rounded-md border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] p-2"
      />
      {loadError ? <AlertBanner tone="error">{loadError}</AlertBanner> : null}
    </div>
  );
}
