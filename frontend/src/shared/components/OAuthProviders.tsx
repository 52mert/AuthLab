import { appConfig } from '../config/env';

export interface ProviderButtonProps {
  readonly startUrl?: string | null;
  readonly previewMode?: boolean;
  readonly disabled?: boolean;
}

const PROVIDER_BTN_CLASSES =
  'relative flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-surface)] px-4 py-2.5 text-sm font-medium text-[var(--al-text-primary)] transition-colors duration-150';

/**
 * Yeniden kullanılabilir Google harici giriş bileşeni.
 * Gerçek uygulamada startUrl yapılandırılmamışsa görünmez.
 * Tasarım önizlemesinde kurulum beklediği açıkça belirtilerek gösterilir.
 */
export function GoogleSignInButton({
  startUrl = appConfig.oauth.googleStartUrl,
  previewMode = false,
  disabled = false,
}: ProviderButtonProps) {
  if (!startUrl && !previewMode) {
    return null;
  }

  const icon = (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.46c-.24 1.25-.96 2.31-2.04 3.02l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.08H12z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.75 0 5.06-.91 6.75-2.46l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64C4.57 19.74 8.02 22 12 22z"
      />
      <path
        fill="#FBBC05"
        d="M6.3 13.76a5.98 5.98 0 0 1 0-3.52V7.6H2.89a9.98 9.98 0 0 0 0 8.8l3.41-2.64z"
      />
      <path
        fill="#4285F4"
        d="M12 6.04c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3 14.74 2 12 2 8.02 2 4.57 4.26 2.89 7.6l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
      />
    </svg>
  );

  if (previewMode && !startUrl) {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        className={`${PROVIDER_BTN_CLASSES} cursor-not-allowed opacity-85`}
      >
        {icon}
        <span>Google ile devam et</span>
        <span className="rounded border border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--al-warning)]">
          Kurulum bekliyor
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (startUrl) {
          window.location.assign(startUrl);
        }
      }}
      className={`${PROVIDER_BTN_CLASSES} cursor-pointer hover:border-[var(--al-border-strong)] hover:bg-[var(--al-bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-55`}
    >
      {icon}
      <span>Google ile devam et</span>
    </button>
  );
}

/**
 * Yeniden kullanılabilir GitHub harici giriş bileşeni.
 * Gerçek uygulamada startUrl yapılandırılmamışsa görünmez.
 * Tasarım önizlemesinde kurulum beklediği açıkça belirtilerek gösterilir.
 */
export function GitHubSignInButton({
  startUrl = appConfig.oauth.githubStartUrl,
  previewMode = false,
  disabled = false,
}: ProviderButtonProps) {
  if (!startUrl && !previewMode) {
    return null;
  }

  const icon = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0">
      <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.09.68-.22.68-.49 0-.24-.01-1.04-.01-1.88-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.04 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.3 9.3 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.71 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2z" />
    </svg>
  );

  if (previewMode && !startUrl) {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        className={`${PROVIDER_BTN_CLASSES} cursor-not-allowed opacity-85`}
      >
        {icon}
        <span>GitHub ile devam et</span>
        <span className="rounded border border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--al-warning)]">
          Kurulum bekliyor
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (startUrl) {
          window.location.assign(startUrl);
        }
      }}
      className={`${PROVIDER_BTN_CLASSES} cursor-pointer hover:border-[var(--al-border-strong)] hover:bg-[var(--al-bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-55`}
    >
      {icon}
      <span>GitHub ile devam et</span>
    </button>
  );
}

export interface OAuthSectionProps {
  readonly googleStartUrl?: string | null;
  readonly githubStartUrl?: string | null;
  readonly previewMode?: boolean;
  readonly disabled?: boolean;
}

export function OAuthSection({
  googleStartUrl = appConfig.oauth.googleStartUrl,
  githubStartUrl = appConfig.oauth.githubStartUrl,
  previewMode = false,
  disabled = false,
}: OAuthSectionProps) {
  const showGoogle = previewMode || Boolean(googleStartUrl);
  const showGitHub = previewMode || Boolean(githubStartUrl);

  if (!showGoogle && !showGitHub) {
    return null;
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2.5">
        {showGoogle ? (
          <GoogleSignInButton
            startUrl={googleStartUrl}
            previewMode={previewMode}
            disabled={disabled}
          />
        ) : null}
        {showGitHub ? (
          <GitHubSignInButton
            startUrl={githubStartUrl}
            previewMode={previewMode}
            disabled={disabled}
          />
        ) : null}
      </div>

      {previewMode && !googleStartUrl && !githubStartUrl ? (
        <p className="m-0 text-xs text-[var(--al-text-secondary)]">
          Harici sağlayıcı başlatma yolları backend tarafında henüz tanımlı değil; gerçek
          uygulamada yapılandırılana kadar gizlenir.
        </p>
      ) : null}

      <div className="relative flex items-center py-1" role="separator" aria-label="veya">
        <div className="flex-1 border-t border-[var(--al-border-subtle)]" />
        <span className="px-3 text-xs text-[var(--al-text-muted)]">veya</span>
        <div className="flex-1 border-t border-[var(--al-border-subtle)]" />
      </div>
    </div>
  );
}
