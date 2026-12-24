import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { ResendConfirmation } from '../components/ResendConfirmation';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { TextField } from '../../shared/components/TextField';
import { consumeEmailCodeFragment } from '../../shared/validation/fragmentCode';
import { AuthLayout } from '../components/AuthLayout';
import type { FlashMessage } from './LoginPage';

export interface ConfirmEmailPageProps {
  readonly initialEmail?: string;
  readonly onNavigate: (path: string, state?: { flash?: FlashMessage }) => void;
}

type ConfirmStage = 'form' | 'success' | 'invalid_or_expired';

export function ConfirmEmailPage({ initialEmail = '', onNavigate }: ConfirmEmailPageProps) {
  const [stage, setStage] = useState<ConfirmStage>('form');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [linkChecked, setLinkChecked] = useState(false);
  const [resendEmail, setResendEmail] = useState(initialEmail);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /**
   * Yalnızca e-postadaki bağlantının #email=...&code=... parçasını okur ve adresi temizler.
   * Token arka planda kalır; GET işlemi hesabı değiştirmez, POST yalnızca açık onayla gider.
   */
  useEffect(() => {
    const fragment = consumeEmailCodeFragment();
    if (fragment.fromFragment) {
      if (fragment.email) {
        setEmail(fragment.email);
        setResendEmail(fragment.email);
      }
      if (fragment.code) {
        setCode(fragment.code);
      }
    }
    setLinkChecked(true);
  }, []);

  const linkEmail = email.trim();
  const linkCode = code.trim();
  const hasLink = linkChecked && linkEmail.length > 0 && linkCode.length > 0;

  async function handleConfirmSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !linkEmail || !linkCode) return;

    setFormError(null);
    setSubmitting(true);
    try {
      await authApi.confirmEmail({ email: linkEmail, code: linkCode });
      setStage('success');
    } catch (error) {
      if (isApiError(error)) {
        if (error.code === 'InvalidOrExpiredConfirmationCode') {
          setStage('invalid_or_expired');
          return;
        }
        setFormError(error.message);
      } else {
        setFormError('Doğrulama sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const loginLink = (
    <p className="m-0 text-center text-sm text-[var(--al-text-secondary)]">
      <a
        href="/login"
        onClick={(e) => {
          e.preventDefault();
          onNavigate('/login');
        }}
        className="text-[var(--al-text-primary)] underline decoration-[var(--al-border-strong)] underline-offset-4 hover:text-[var(--al-accent-bright)]"
      >
        Giriş sayfasına dön
      </a>
    </p>
  );

  const newLinkRequest = (
    <div className="space-y-3">
      <TextField
        id="resend-email"
        name="resendEmail"
        type="email"
        label="Doğrulama adresi"
        value={resendEmail}
        onChange={setResendEmail}
        placeholder="ornek@alanadi.com"
        autoComplete="email"
        spellCheck={false}
        maxLength={256}
      />
      <ResendConfirmation key={resendEmail} email={resendEmail} />
    </div>
  );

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
              E-posta doğrulandı
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Hesabın giriş yapmaya hazır
            </p>
          </div>

          <AlertBanner tone="success">
            E-posta doğrulama işlemin başarıyla tamamlandı. Artık hesabına giriş yapabilirsin.
          </AlertBanner>

          <Button
            type="button"
            variant="primary"
            fullWidth
            onClick={() =>
              onNavigate('/login', {
                flash: {
                  tone: 'success',
                  text: 'E-posta adresin doğrulandı. Şimdi giriş yapabilirsin.',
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

  if (hasLink && stage === 'form') {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              E-postayı doğrula
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Bağlantıdaki adresi kontrol edip doğrulamayı onayla.
            </p>
          </div>

          <AlertBanner tone="info">
            Bu bağlantı gönderildiği andan itibaren 1 saat geçerlidir.
          </AlertBanner>

          <form onSubmit={handleConfirmSubmit} noValidate className="space-y-4">
            {formError ? <AlertBanner tone="error">{formError}</AlertBanner> : null}

            <div className="space-y-1.5">
              <label
                htmlFor="confirm-email"
                className="block text-sm font-medium text-[var(--al-text-primary)]"
              >
                E-posta
              </label>
              <input
                id="confirm-email"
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

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={submitting}
              loadingText="Doğrulanıyor..."
            >
              E-postayı doğrula
            </Button>
          </form>

          {loginLink}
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
              Bağlantı geçersiz veya süresi dolmuş
            </h1>
            <p className="m-0 text-sm text-[var(--al-text-secondary)]">
              Doğrulama bağlantıları 1 saat geçerlidir
            </p>
          </div>

          <AlertBanner tone="error">
            Bu doğrulama bağlantısı geçersiz, eksik ya da 1 saatlik geçerlilik süresi dolmuş
            olabilir. Yeni bir bağlantı isteyebilirsin.
          </AlertBanner>

          {newLinkRequest}
          {loginLink}
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout onNavigate={(path) => onNavigate(path)}>
      <div className="space-y-6">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
            Yeni doğrulama bağlantısı iste
          </h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            Doğrulama bağlantısı eksikse ya da bu sayfaya bağlantı olmadan geldiysen e-posta
            adresini girip yeni bir doğrulama bağlantısı isteyebilirsin.
          </p>
        </div>

        {newLinkRequest}
        {loginLink}
      </div>
    </AuthLayout>
  );
}
