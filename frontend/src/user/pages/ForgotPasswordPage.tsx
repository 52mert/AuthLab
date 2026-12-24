import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { appConfig } from '../../shared/config/env';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { TextField } from '../../shared/components/TextField';
import { TurnstileWidget } from '../../shared/components/TurnstileWidget';
import { validateEmail } from '../../shared/validation/passwordRules';
import { AuthLayout } from '../components/AuthLayout';

export const RESET_COOLDOWN_SECONDS = 60;

// Only a deadline, never an address or credential.
const deadlineKey = 'authlab.reset.until';
function remaining() {
  try {
    const seconds = Math.ceil((Number(sessionStorage.getItem(deadlineKey)) - Date.now()) / 1000);
    return seconds > 0 && seconds <= RESET_COOLDOWN_SECONDS ? seconds : 0;
  } catch { return 0; }
}

export interface ForgotPasswordPageProps {
  readonly initialEmail?: string;
  readonly onNavigate: (path: string, state?: { email?: string }) => void;
}

export function ForgotPasswordPage({ initialEmail = '', onNavigate }: ForgotPasswordPageProps) {
  const [email, setEmail] = useState(initialEmail);
  const [touched, setTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(remaining);

  const [captchaRequired, setCaptchaRequired] = useState(Boolean(appConfig.turnstileSiteKey));
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetCounter, setTurnstileResetCounter] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const emailError = touched ? validateEmail(email) ?? undefined : undefined;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || cooldownSeconds > 0) return;

    setTouched(true);
    setFormError(null);

    const err = validateEmail(email);
    if (err) {
      return;
    }

    if (captchaRequired && appConfig.turnstileSiteKey && !turnstileToken) {
      setFormError('Devam etmek için güvenlik doğrulamasını tamamla.');
      return;
    }

    setSubmitting(true);
    try {
      await authApi.forgotPassword({ email: email.trim() }, turnstileToken ?? undefined);
      setSentMessage(
        'Adres uygunsa e-posta gönderilecek. Son e-postadaki “Parolamı yenile” bağlantısı 10 dakika geçerlidir.',
      );
      try { sessionStorage.setItem(deadlineKey, String(Date.now() + RESET_COOLDOWN_SECONDS * 1000)); }
      catch { /* Storage disabled: server throttling still applies. */ }
      setCooldownSeconds(RESET_COOLDOWN_SECONDS);
      if (captchaRequired) {
        setTurnstileResetCounter((c) => c + 1);
      }
    } catch (error) {
      if (isApiError(error)) {
        if (error.kind === 'captcha_required') {
          setCaptchaRequired(true);
          setTurnstileResetCounter((c) => c + 1);
          setFormError(error.message);
        } else {
          setFormError(error.message);
          if (captchaRequired) {
            setTurnstileResetCounter((c) => c + 1);
          }
        }
      } else {
        setFormError('Parola sıfırlama talebi sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout onNavigate={(path) => onNavigate(path)}>
      <div className="space-y-6">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">
            Şifremi unuttum
          </h1>
          <p className="m-0 text-sm text-[var(--al-text-secondary)]">
            Parolanı yenilemek için hesabının e-posta adresini gir; e-postana yeni bir bağlantı gönderelim.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {formError ? <AlertBanner tone="error">{formError}</AlertBanner> : null}
          {sentMessage ? (
            <AlertBanner tone="info" title="Talep alındı">
              {sentMessage}
            </AlertBanner>
          ) : null}

          <TextField
            id="forgot-email"
            name="email"
            type="email"
            label="E-posta"
            value={email}
            onChange={setEmail}
            onBlur={() => setTouched(true)}
            placeholder="ornek@alanadi.com"
            autoComplete="username"
            spellCheck={false}
            enterKeyHint="done"
            required
            disabled={submitting}
            maxLength={256}
            error={emailError}
          />

          <TurnstileWidget
            action="forgot_password"
            active={captchaRequired}
            resetCounter={turnstileResetCounter}
            onTokenChange={setTurnstileToken}
          />

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            loadingText="Gönderiliyor..."
            disabled={cooldownSeconds > 0}
          >
            {cooldownSeconds > 0 ? (
              <span className="tabular-nums">
                Tekrar istemek için {cooldownSeconds} sn bekle
              </span>
            ) : (
              'Bağlantı gönder'
            )}
          </Button>
        </form>

        <div className="space-y-2.5 pt-1">
          <p className="m-0 pt-1 text-center text-sm text-[var(--al-text-secondary)]">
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
        </div>
      </div>
    </AuthLayout>
  );
}
