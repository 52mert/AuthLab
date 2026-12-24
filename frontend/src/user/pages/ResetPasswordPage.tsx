import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { PasswordField } from '../../shared/components/PasswordField';
import { consumeEmailCodeFragment } from '../../shared/validation/fragmentCode';
import { isPasswordValid } from '../../shared/validation/passwordRules';
import { AuthLayout } from '../components/AuthLayout';
import type { FlashMessage } from './LoginPage';

export interface ResetPasswordPageProps {
  readonly initialEmail?: string;
  readonly onNavigate: (
    path: string,
    state?: { email?: string; flash?: FlashMessage },
  ) => void;
}

type ResetStage = 'form' | 'success' | 'invalid_or_expired';

export function ResetPasswordPage({ initialEmail = '', onNavigate }: ResetPasswordPageProps) {
  const [stage, setStage] = useState<ResetStage>('form');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [linkChecked, setLinkChecked] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [serverFieldErrors, setServerFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /**
   * Yalnızca e-postadaki bağlantının #email=...&code=... parçasını okur ve adresi temizler.
   * Token arka planda kalır; GET işlemi hesabı değiştirmez, POST yalnızca açık onayla gider.
   */
  useEffect(() => {
    const fragment = consumeEmailCodeFragment();
    if (fragment.fromFragment) {
      if (fragment.email) setEmail(fragment.email);
      if (fragment.code) setCode(fragment.code);
    }
    setLinkChecked(true);
  }, []);

  const linkEmail = email.trim();
  const linkCode = code.trim();
  const hasLink = linkChecked && linkEmail.length > 0 && linkCode.length > 0;

  const passwordInvalid = !isPasswordValid(newPassword);
  const passwordError =
    serverFieldErrors['newPassword'] ??
    (touchedPassword && passwordInvalid
      ? 'Yeni parola yukarıdaki tüm kuralları sağlamalıdır.'
      : undefined);

  function requestNewLink() {
    onNavigate('/forgot-password', linkEmail ? { email: linkEmail } : undefined);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !linkEmail || !linkCode) return;

    setTouchedPassword(true);
    setServerFieldErrors({});
    setFormError(null);
    if (!isPasswordValid(newPassword)) return;

    setSubmitting(true);
    try {
      await authApi.resetPassword({
        email: linkEmail,
        code: linkCode,
        newPassword,
      });
      setNewPassword('');
      setTouchedPassword(false);
      setStage('success');
    } catch (error) {
      if (isApiError(error)) {
        if (error.code === 'InvalidOrExpiredResetCodeOrPassword') {
          setNewPassword('');
          setStage('invalid_or_expired');
          return;
        }
        if (error.fieldErrors) {
          setServerFieldErrors(error.fieldErrors);
        }
        setFormError(error.message);
      } else {
        setFormError('Parola yenileme sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!linkChecked) {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <p role="status" className="m-0 text-sm text-[var(--al-text-secondary)]">
          Bağlantı kontrol ediliyor...
        </p>
      </AuthLayout>
    );
  }

  if (stage === 'success') {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              Parolan yenilendi
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Önceki oturumların güvenlik nedeniyle kapatıldı
            </p>
          </div>

          <AlertBanner tone="success">
            Yeni parolan kaydedildi. Şimdi yeni parolanla hesabına giriş yapabilirsin.
          </AlertBanner>

          <Button
            type="button"
            variant="primary"
            fullWidth
            onClick={() =>
              onNavigate('/login', {
                flash: {
                  tone: 'success',
                  text: 'Parolan yenilendi. Yeni parolanla giriş yapabilirsin.',
                },
              })
            }
          >
            Giriş yap
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (stage === 'invalid_or_expired') {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              Parola yenilenemedi
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Sıfırlama bağlantıları 10 dakika geçerlidir
            </p>
          </div>

          <AlertBanner tone="error">
            Bağlantı geçersiz veya süresi dolmuş olabilir. Yeni bir bağlantı isteyip tekrar dene.
          </AlertBanner>

          <div className="space-y-2.5">
            <Button type="button" variant="primary" fullWidth onClick={requestNewLink}>
              Yeni bağlantı iste
            </Button>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              onClick={() => onNavigate('/login')}
            >
              Giriş sayfasına dön
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  if (!hasLink) {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              Parola yenileme bağlantısı gerekli
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Parolanı yenilemek için e-postandaki güncel bağlantıyı aç. Bağlantı eksikse yeni
              bir bağlantı isteyebilirsin.
            </p>
          </div>

          <div className="space-y-2.5">
            <Button type="button" variant="primary" fullWidth onClick={requestNewLink}>
              Yeni bağlantı iste
            </Button>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              onClick={() => onNavigate('/login')}
            >
              Giriş sayfasına dön
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout onNavigate={(path) => onNavigate(path)}>
      <div className="space-y-6">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
            Parolayı yenile
          </h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            E-postandaki bağlantıyla yeni parolanı belirle.
          </p>
        </div>

        <AlertBanner tone="info">
          Bu bağlantı gönderildiği andan itibaren 10 dakika geçerlidir.
        </AlertBanner>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {formError ? <AlertBanner tone="error">{formError}</AlertBanner> : null}

          <div className="space-y-1.5">
            <label
              htmlFor="reset-email"
              className="block text-sm font-medium text-[var(--al-text-primary)]"
            >
              E-posta
            </label>
            <input
              id="reset-email"
              name="email"
              type="email"
              value={email}
              readOnly
              aria-readonly="true"
              autoComplete="username"
              spellCheck={false}
              className="min-h-[44px] w-full rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-input)] px-3.5 py-2.5 text-sm text-[var(--al-text-primary)]"
            />
          </div>

          <PasswordField
            id="reset-new-password"
            name="newPassword"
            label="Yeni parola"
            value={newPassword}
            onChange={setNewPassword}
            onBlur={() => setTouchedPassword(true)}
            autoComplete="new-password"
            enterKeyHint="done"
            required
            disabled={submitting}
            showRules
            showRuleErrors={touchedPassword && passwordInvalid}
            error={passwordError}
          />

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            loadingText="Parola yenileniyor..."
          >
            Parolayı yenile
          </Button>
        </form>

        <p className="m-0 text-center text-sm text-[var(--al-text-secondary)]">
          Bağlantının süresi doldu mu?{' '}
          <a
            href="/forgot-password"
            onClick={(e) => {
              e.preventDefault();
              requestNewLink();
            }}
            className="text-[var(--al-accent-bright)] no-underline hover:underline"
          >
            Yeni bağlantı iste
          </a>
        </p>
      </div>
    </AuthLayout>
  );
}
