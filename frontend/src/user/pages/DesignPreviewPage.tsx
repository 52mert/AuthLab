import { AlertBanner } from '../../shared/components/AlertBanner';
import { LoginPage } from './LoginPage';

export interface DesignPreviewPageProps {
  readonly onNavigate: (path: string) => void;
}

/**
 * Tasarım önizlemesi:
 * Google ve GitHub bileşenlerinin görünümünü ve kurulum beklediklerini açıkça gösterir.
 * Gerçek giriş ekranında bu butonlar backend başlatma yolları yapılandırılana kadar gizlidir.
 */
export function DesignPreviewPage({ onNavigate }: DesignPreviewPageProps) {
  return (
    <div className="min-h-dvh bg-[var(--al-bg-canvas)]">
      <div className="border-b border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] px-5 py-2.5 sm:px-8">
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center justify-between gap-2 text-xs text-[var(--al-text-secondary)]">
          <span>
            <strong className="text-[var(--al-accent-bright)]">Tasarım Önizlemesi</strong> — Google
            ve GitHub bileşenleri kurulum bekliyor durumunda gösterilir; bu görünüm istek göndermez.
          </span>
          <a
            href="/login"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/login');
            }}
            className="text-[var(--al-text-primary)] underline underline-offset-4 hover:text-[var(--al-accent-bright)]"
          >
            Gerçek giriş ekranına dön
          </a>
        </div>
      </div>

      <LoginPage
        previewOAuth
        onNavigate={onNavigate}
        onLoginSuccess={() => undefined}
        flash={null}
      />

      <div className="mx-auto max-w-[400px] px-5 pb-10">
        <AlertBanner tone="info" title="Üretim görünürlük kuralı">
          Gerçek uygulamada Google ve GitHub butonları yalnızca{' '}
          <code className="font-mono-code text-xs">VITE_OAUTH_GOOGLE_START_URL</code> veya{' '}
          <code className="font-mono-code text-xs">VITE_OAUTH_GITHUB_START_URL</code> tanımlıysa
          gösterilir.
        </AlertBanner>
      </div>
    </div>
  );
}
