import { AlertBanner, type AlertTone } from '../../shared/components/AlertBanner';
import { LoginForm } from '../../shared/components/LoginForm';
import { OAuthSection } from '../../shared/components/OAuthProviders';
import { AuthLayout } from '../components/AuthLayout';

export interface FlashMessage {
  readonly tone: AlertTone;
  readonly text: string;
}

export interface LoginPageProps {
  readonly flash?: FlashMessage | null;
  readonly onClearFlash?: () => void;
  readonly onNavigate: (path: string) => void;
  readonly onLoginSuccess: () => Promise<void> | void;
  readonly previewOAuth?: boolean;
}

export function LoginPage({
  flash,
  onClearFlash,
  onNavigate,
  onLoginSuccess,
  previewOAuth = false,
}: LoginPageProps) {
  return (
    <AuthLayout onNavigate={onNavigate}>
      <div className="space-y-6">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em] text-[var(--al-text-primary)]">
            Tekrar hoş geldin
          </h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            Hesabına giriş yap
          </p>
        </div>

        {flash ? <AlertBanner tone={flash.tone}>{flash.text}</AlertBanner> : null}

        <OAuthSection previewMode={previewOAuth} />

        <LoginForm
          idPrefix="user-login"
          submitLabel="Giriş yap"
          previewDisabled={previewOAuth}
          {...(onClearFlash ? { onSubmitAttempt: onClearFlash } : {})}
          passwordLabelRight={
            <a
              href="/forgot-password"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/forgot-password');
              }}
              className="inline-flex min-h-[32px] items-center text-xs text-[var(--al-text-secondary)] no-underline transition-colors hover:text-[var(--al-text-primary)]"
            >
              Şifremi unuttum
            </a>
          }
          onSuccess={onLoginSuccess}
        />

        <div className="space-y-2.5 pt-2 text-center text-sm text-[var(--al-text-secondary)]">
          <p className="m-0">
            Hesabın yok mu?{' '}
            <a
              href="/register"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/register');
              }}
              className="font-medium text-[var(--al-text-primary)] underline decoration-[var(--al-border-strong)] underline-offset-4 transition-colors hover:text-[var(--al-accent-bright)] hover:decoration-[var(--al-accent-bright)]"
            >
              Hesap oluştur
            </a>
          </p>
          <p className="m-0 text-xs">
            Doğrulama bağlantısı gelmedi mi?{' '}
            <a
              href="/confirm-email"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/confirm-email');
              }}
              className="text-[var(--al-accent-bright)] no-underline hover:underline"
            >
              Yeni bağlantı iste
            </a>
          </p>
        </div>
      </div>
    </AuthLayout>
  );
}
