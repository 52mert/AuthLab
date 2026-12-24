import type { SessionNotice } from '../../shared/auth/types';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { BrandMark } from '../../shared/components/BrandHeader';
import { LoginForm } from '../../shared/components/LoginForm';

export interface AdminLoginViewProps {
  readonly notice?: SessionNotice | null;
  readonly onClearNotice?: () => void;
  readonly onLoginSuccess: () => Promise<void> | void;
}

export function AdminLoginView({ notice, onClearNotice, onLoginSuccess }: AdminLoginViewProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--al-bg-canvas)] text-[var(--al-text-primary)]">
      <header className="flex items-center justify-between px-5 pt-4 sm:px-8 sm:pt-6">
        <BrandMark badge="Yerel Yönetim" />
      </header>

      <main className="flex flex-1 flex-col justify-center px-5 py-10 sm:py-14">
        <div className="mx-auto w-full max-w-[400px] space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              Yerel yönetim girişi
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Yetkili AuthLab hesabınla oturum aç
            </p>
          </div>

          {notice ? (
            <AlertBanner tone={notice.tone}>
              {notice.text === 'Yönetim erişimi bulunmuyor' ? <h2>{notice.text}</h2> : notice.text}
            </AlertBanner>
          ) : null}

          <LoginForm
            idPrefix="admin-login"
            submitLabel="Yönetim paneline giriş yap"
            {...(onClearNotice ? { onSubmitAttempt: onClearNotice } : {})}
            onSuccess={onLoginSuccess}
          />

          <p className="m-0 text-xs leading-relaxed text-[var(--al-text-muted)]">
            Yalnızca bu bilgisayardaki yetkili hesaplar içindir.
          </p>
        </div>
      </main>
    </div>
  );
}
