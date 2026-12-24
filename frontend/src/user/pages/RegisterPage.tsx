import { ResendConfirmation } from '../components/ResendConfirmation';
import { useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { appConfig } from '../../shared/config/env';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { PasswordField } from '../../shared/components/PasswordField';
import { TextField } from '../../shared/components/TextField';
import { TurnstileWidget } from '../../shared/components/TurnstileWidget';
import {
  DISPLAY_NAME_MAX,
  isPasswordValid,
  validateDisplayName,
  validateEmail,
} from '../../shared/validation/passwordRules';
import { AuthLayout } from '../components/AuthLayout';

export interface RegisterPageProps {
  readonly onNavigate: (path: string, state?: { email?: string }) => void;
}

export function RegisterPage({ onNavigate }: RegisterPageProps) {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [touched, setTouched] = useState({
    displayName: false,
    email: false,
    password: false,
  });
  const [serverFieldErrors, setServerFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const [captchaRequired, setCaptchaRequired] = useState(Boolean(appConfig.turnstileSiteKey));
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetCounter, setTurnstileResetCounter] = useState(0);

  const displayNameError =
    serverFieldErrors['displayName'] ??
    (touched.displayName ? validateDisplayName(displayName) ?? undefined : undefined);

  const emailError =
    serverFieldErrors['email'] ??
    (touched.email ? validateEmail(email) ?? undefined : undefined);

  const passwordInvalid = !isPasswordValid(password);
  const passwordError =
    serverFieldErrors['password'] ??
    (touched.password && passwordInvalid
      ? 'Parola yukarıdaki tüm güvenlik kurallarını sağlamalıdır.'
      : undefined);

  function clearServerError(field: string) {
    if (!serverFieldErrors[field]) return;
    setServerFieldErrors((prev) => {
      const copy = { ...prev };
      delete copy[field];
      return copy;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setTouched({ displayName: true, email: true, password: true });
    setServerFieldErrors({});
    setFormError(null);

    const nameErr = validateDisplayName(displayName);
    const emailErr = validateEmail(email);
    const passValid = isPasswordValid(password);
    if (nameErr || emailErr || !passValid) {
      return;
    }

    if (captchaRequired && appConfig.turnstileSiteKey && !turnstileToken) {
      setFormError('Devam etmek için güvenlik doğrulamasını tamamla.');
      return;
    }

    setSubmitting(true);
    try {
      await authApi.register(
        { displayName, email, password },
        turnstileToken ?? undefined,
      );
      setSubmittedEmail(email.trim());
      setPassword('');
    } catch (error) {
      if (isApiError(error)) {
        if (error.kind === 'captcha_required') {
          setCaptchaRequired(true);
          setTurnstileResetCounter((c) => c + 1);
          setFormError(error.message);
        } else {
          if (error.fieldErrors) {
            setServerFieldErrors(error.fieldErrors);
          }
          setFormError(error.message);
          if (captchaRequired) {
            setTurnstileResetCounter((c) => c + 1);
          }
        }
      } else {
        setFormError('Kayıt isteği sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedEmail) {
    return (
      <AuthLayout onNavigate={(path) => onNavigate(path)}>
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
              E-postanı kontrol et
            </h1>
            <p className="m-0 break-all text-sm text-[var(--al-text-secondary)]">{submittedEmail}</p>
          </div>
          <div className="space-y-3 text-sm text-[var(--al-text-secondary)]">
            <p>Yeni bir adresle kaydolduysan e-postandaki doğrulama bağlantısını aç. Bağlantı 1 saat geçerlidir.</p>
            <p>Bu adresle zaten bir hesabın varsa adın ve parolan değişmez. Adresini daha önce doğruladıysan yeni bağlantı gönderilmez.</p>
          </div>
          <div className="space-y-2">
            <Button fullWidth onClick={() => onNavigate('/login')}>Giriş yap</Button>
            <Button variant="ghost" fullWidth onClick={() => onNavigate('/forgot-password', { email: submittedEmail })}>
              Şifremi unuttum
            </Button>
          </div>
          <div className="space-y-3 border-t border-[var(--al-border-subtle)] pt-4">
            <ResendConfirmation email={submittedEmail} />
            <Button variant="ghost" fullWidth onClick={() => {
              setSubmittedEmail(null);
              setTouched({ displayName: false, email: false, password: false });
              setTurnstileToken(null);
              setTurnstileResetCounter(c => c + 1);
            }}>E-posta adresini düzelt</Button>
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
            Hesap oluştur
          </h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            Yeni bir AuthLab hesabı aç
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {formError ? <AlertBanner tone="error">{formError}</AlertBanner> : null}

          <TextField
            id="register-display-name"
            name="displayName"
            type="text"
            label="Görünen ad"
            value={displayName}
            onChange={(next) => {
              setDisplayName(next);
              clearServerError('displayName');
            }}
            onBlur={() => setTouched((prev) => ({ ...prev, displayName: true }))}
            placeholder="Ad Soyad"
            autoComplete="name"
            enterKeyHint="next"
            required
            disabled={submitting}
            maxLength={DISPLAY_NAME_MAX}
            hint="1–50 karakter arasında"
            error={displayNameError}
          />

          <TextField
            id="register-email"
            name="email"
            type="email"
            label="E-posta"
            value={email}
            onChange={(next) => {
              setEmail(next);
              clearServerError('email');
            }}
            onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
            placeholder="ornek@alanadi.com"
            autoComplete="username"
            spellCheck={false}
            enterKeyHint="next"
            required
            disabled={submitting}
            maxLength={256}
            error={emailError}
          />

          <PasswordField
            id="register-password"
            name="password"
            label="Parola"
            value={password}
            onChange={(next) => {
              setPassword(next);
              clearServerError('password');
            }}
            onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
            autoComplete="new-password"
            enterKeyHint="done"
            required
            disabled={submitting}
            showRules
            showRuleErrors={touched.password && passwordInvalid}
            error={passwordError}
          />

          <TurnstileWidget
            action="register"
            active={captchaRequired}
            resetCounter={turnstileResetCounter}
            onTokenChange={setTurnstileToken}
          />

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            loadingText="Hesap oluşturuluyor..."
          >
            Hesap oluştur
          </Button>
        </form>

        <p className="m-0 pt-1 text-center text-sm text-[var(--al-text-secondary)]">
          Zaten hesabın var mı?{' '}
          <a
            href="/login"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/login');
            }}
            className="font-medium text-[var(--al-text-primary)] underline decoration-[var(--al-border-strong)] underline-offset-4 transition-colors hover:text-[var(--al-accent-bright)] hover:decoration-[var(--al-accent-bright)]"
          >
            Giriş yap
          </a>
        </p>
      </div>
    </AuthLayout>
  );
}
