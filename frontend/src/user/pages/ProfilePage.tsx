import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { sessionStore } from '../../shared/auth/sessionStore';
import type { UserProfile } from '../../shared/auth/types';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { PasswordField } from '../../shared/components/PasswordField';
import { isPasswordValid } from '../../shared/validation/passwordRules';
import { AuthLayout } from '../components/AuthLayout';
import type { FlashMessage } from './LoginPage';

export interface ProfilePageProps {
  readonly onNavigate: (path: string, state?: { flash?: FlashMessage }) => void;
}

export function ProfilePage({ onNavigate }: ProfilePageProps) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [touched, setTouched] = useState({ currentPassword: false, newPassword: false });
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeFieldErrors, setChangeFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [changingPassword, setChangingPassword] = useState(false);

  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadProfile() {
      setLoadingProfile(true);
      setProfileError(null);
      try {
        const data = await authApi.me(controller.signal);
        if (active) {
          setProfile(data);
        }
      } catch (error) {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        if (isApiError(error) && (error.kind === 'unauthorized' || error.kind === 'forbidden')) {
          const notice = error.sessionNotice ?? sessionStore.consumeEndNotice();
          sessionStore.clear();
          onNavigate('/login', {
            flash: notice ?? {
              tone: 'warning',
              text: error.message,
            },
          });
          return;
        }
        setProfileError(
          isApiError(error)
            ? error.message
            : 'Profil bilgileri yüklenemedi. Lütfen tekrar dene.',
        );
      } finally {
        if (active) setLoadingProfile(false);
      }
    }

    void loadProfile();
    return () => {
      active = false;
      controller.abort();
    };
  }, [onNavigate]);

  async function handleCopyId() {
    if (!profile || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(profile.id);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Pano erişimi reddedilirse sessizce geç.
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changingPassword) return;

    setTouched({ currentPassword: true, newPassword: true });
    setChangeError(null);
    setChangeFieldErrors({});

    if (currentPassword.length === 0 || !isPasswordValid(newPassword)) {
      return;
    }

    setChangingPassword(true);
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      onNavigate('/login', {
        flash: {
          tone: 'success',
          text: 'Parolan değiştirildi. Güvenlik gereği oturumun kapatıldı; yeni parolanla tekrar giriş yap.',
        },
      });
    } catch (error) {
      if (isApiError(error)) {
        if (error.kind === 'unauthorized' || error.kind === 'forbidden') {
          const notice = error.sessionNotice ?? sessionStore.consumeEndNotice();
          sessionStore.clear();
          onNavigate('/login', {
            flash: notice ?? { tone: 'warning', text: error.message },
          });
          return;
        }
        if (error.fieldErrors) {
          setChangeFieldErrors(error.fieldErrors);
        }
        setChangeError(error.message);
      } else {
        setChangeError('Parola değiştirilirken beklenmeyen bir hata oluştu.');
      }
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await authApi.logout();
      onNavigate('/login', {
        flash: { tone: 'info', text: 'Oturumunuz güvenli şekilde kapatıldı.' },
      });
    } catch (error) {
      setLogoutError(
        isApiError(error) && error.status === 429 ? error.message
        : isApiError(error) && error.status === 409 ? 'Bu sekmenin oturumu değişmiş. Sayfayı yenileyip hesabını kontrol et.'
        : 'Çıkış doğrulanamadı. Bağlantını kontrol edip tekrar dene.',
      );
    } finally {
      setLoggingOut(false);
    }
  }

  const newPasswordInvalid = !isPasswordValid(newPassword);
  const currentPasswordError =
    changeFieldErrors['currentPassword'] ??
    (touched.currentPassword && currentPassword.length === 0
      ? 'Mevcut parola zorunludur.'
      : undefined);
  const newPasswordError =
    changeFieldErrors['newPassword'] ??
    (touched.newPassword && newPasswordInvalid
      ? 'Yeni parola yukarıdaki tüm kuralları sağlamalıdır.'
      : undefined);

  return (
    <AuthLayout
      onNavigate={(path) => onNavigate(path)}
      maxWidthClass="max-w-[520px]"
      headerRight={
        <Button
          type="button"
          variant="secondary"
          loading={loggingOut}
          loadingText="Çıkış yapılıyor..."
          onClick={() => void handleLogout()}
        >
          Çıkış yap
        </Button>
      }
    >
      <div className="space-y-8">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">Hesap profili</h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            Aktif oturumunla ilişkili hesap bilgileri
          </p>
        </div>

        {logoutError ? <AlertBanner tone="warning">{logoutError}</AlertBanner> : null}

        {loadingProfile ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] px-4 py-6 text-sm text-[var(--al-text-secondary)]"
          >
            Profil bilgileri yükleniyor...
          </div>
        ) : profileError ? (
          <AlertBanner tone="error">{profileError}</AlertBanner>
        ) : profile ? (
          <section
            aria-labelledby="profile-details-heading"
            className="space-y-4 rounded-lg border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] p-5"
          >
            <h2
              id="profile-details-heading"
              className="m-0 border-b border-[var(--al-border-subtle)] pb-3 text-sm font-semibold text-[var(--al-text-primary)]"
            >
              Kimlik bilgileri
            </h2>

            <dl className="m-0 divide-y divide-[var(--al-border-subtle)] text-sm">
              <div className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--al-text-secondary)]">Görünen ad</dt>
                <dd className="m-0 font-medium text-[var(--al-text-primary)] break-words">
                  {profile.displayName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-3">
                <dt className="text-[var(--al-text-secondary)]">Hesap rolü</dt>
                <dd className="m-0 rounded-md border border-[var(--al-border-default)] px-2.5 py-1 text-xs font-medium">
                  {profile.role === 'User' ? 'Kullanıcı' : profile.role === 'Moderator' ? 'Moderatör' : profile.role ?? 'Bilinmiyor'}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--al-text-secondary)]">E-posta</dt>
                <dd className="m-0 font-medium text-[var(--al-text-primary)] break-all">
                  {profile.email}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--al-text-secondary)]">E-posta doğrulaması</dt>
                <dd className="m-0">
                  <span
                    className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${
                      profile.emailConfirmed
                        ? 'border-[var(--al-success-border)] bg-[var(--al-success-bg)] text-[var(--al-success)]'
                        : 'border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] text-[var(--al-warning)]'
                    }`}
                  >
                    {profile.emailConfirmed ? 'Doğrulandı' : 'Doğrulanmadı'}
                  </span>
                </dd>
              </div>

              <div className="flex flex-col gap-2 py-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--al-text-secondary)]">Kullanıcı kimliği</dt>
                <dd className="m-0 flex items-center gap-2">
                  <code className="font-mono-code text-xs text-[var(--al-text-primary)] break-all">
                    {profile.id}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyId()}
                    className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded border border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] px-3 text-xs font-medium text-[var(--al-text-secondary)] hover:border-[var(--al-border-strong)] hover:text-[var(--al-text-primary)]"
                  >
                    {copiedId ? 'Kopyalandı' : 'Kopyala'}
                  </button>
                </dd>
              </div>
            </dl>

            <p className="m-0 border-t border-[var(--al-border-subtle)] pt-3 text-xs text-[var(--al-text-muted)]">
              Oturumun bu tarayıcıda en fazla 7 gün açık kalır. Ortak bilgisayarlarda çıkış yapmayı unutma.
            </p>
          </section>
        ) : null}

        <section
          aria-labelledby="change-password-heading"
          className="space-y-4 rounded-lg border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] p-5"
        >
          <div className="space-y-1">
            <h2
              id="change-password-heading"
              className="m-0 text-sm font-semibold text-[var(--al-text-primary)]"
            >
              Parola değiştir
            </h2>
            <p className="m-0 text-xs text-[var(--al-text-secondary)]">
              Parola değiştiğinde mevcut oturumun sonlandırılır ve yeni parolanla giriş yapman
              gerekir.
            </p>
          </div>

          <form onSubmit={handleChangePassword} noValidate className="space-y-4">
            {changeError ? <AlertBanner tone="error">{changeError}</AlertBanner> : null}

            <PasswordField
              id="profile-current-password"
              name="currentPassword"
              label="Mevcut parola"
              value={currentPassword}
              onChange={setCurrentPassword}
              onBlur={() => setTouched((prev) => ({ ...prev, currentPassword: true }))}
              autoComplete="current-password"
              enterKeyHint="next"
              required
              disabled={changingPassword}
              error={currentPasswordError}
            />

            <PasswordField
              id="profile-new-password"
              name="newPassword"
              label="Yeni parola"
              value={newPassword}
              onChange={setNewPassword}
              onBlur={() => setTouched((prev) => ({ ...prev, newPassword: true }))}
              autoComplete="new-password"
              enterKeyHint="done"
              required
              disabled={changingPassword}
              showRules
              showRuleErrors={touched.newPassword && newPasswordInvalid}
              error={newPasswordError}
            />

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={changingPassword}
              loadingText="Parola değiştiriliyor..."
            >
              Parolayı değiştir
            </Button>
          </form>
        </section>
      </div>
    </AuthLayout>
  );
}
