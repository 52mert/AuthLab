import { useState, type FormEvent, type ReactNode } from 'react';
import { authApi } from '../api/authApi';
import { isApiError } from '../api/httpClient';
import { validateEmail } from '../validation/passwordRules';
import { AlertBanner } from './AlertBanner';
import { Button } from './Button';
import { PasswordField } from './PasswordField';
import { TextField } from './TextField';
import { TurnstileWidget } from './TurnstileWidget';

export interface LoginFormProps {
  readonly idPrefix?: string;
  readonly submitLabel?: string;
  readonly passwordLabelRight?: ReactNode;
  readonly previewDisabled?: boolean;
  readonly onSubmitAttempt?: () => void;
  readonly onSuccess: () => Promise<void> | void;
}

export function LoginForm({
  idPrefix = 'login',
  submitLabel = 'Giriş yap',
  passwordLabelRight,
  previewDisabled = false,
  onSubmitAttempt,
  onSuccess,
}: LoginFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<{ email: boolean; password: boolean }>({
    email: false,
    password: false,
  });
  const [serverFieldErrors, setServerFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetCounter, setTurnstileResetCounter] = useState(0);

  const emailClientError = touched.email ? validateEmail(email) : null;
  const passwordClientError =
    touched.password && password.length === 0 ? 'Parola zorunludur.' : null;

  const emailError = serverFieldErrors['email'] ?? emailClientError ?? undefined;
  const passwordError = serverFieldErrors['password'] ?? passwordClientError ?? undefined;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || previewDisabled) return;

    onSubmitAttempt?.();
    setTouched({ email: true, password: true });
    setServerFieldErrors({});
    setFormError(null);

    const emailErr = validateEmail(email);
    const passErr = password.length === 0 ? 'Parola zorunludur.' : null;
    if (emailErr || passErr) {
      return;
    }

    if (captchaRequired && !turnstileToken) {
      setFormError('Devam etmek için güvenlik doğrulamasını tamamla.');
      return;
    }

    setSubmitting(true);
    try {
      await authApi.login(
        { email, password },
        turnstileToken ?? undefined,
      );
      setPassword('');
      setCaptchaRequired(false);
      setTurnstileToken(null);
      await onSuccess();
    } catch (error) {
      if (isApiError(error)) {
        if (error.code === 'StaffRequired') {
          setPassword('');
          setTurnstileToken(null);
          if (captchaRequired) setTurnstileResetCounter(c => c + 1);
          setFormError('Yönetim yetkin yok.');
          return;
        }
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
        setFormError('Giriş sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {formError ? <AlertBanner tone="error">{formError}</AlertBanner> : null}

      <TextField
        id={`${idPrefix}-email`}
        name="email"
        type="email"
        label="E-posta"
        value={email}
        onChange={(next) => {
          setEmail(next);
          if (serverFieldErrors['email']) {
            setServerFieldErrors((prev) => {
              const copy = { ...prev };
              delete copy['email'];
              return copy;
            });
          }
        }}
        onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
        placeholder="ornek@alanadi.com"
        autoComplete="username"
        spellCheck={false}
        enterKeyHint="next"
        required
        disabled={submitting || previewDisabled}
        maxLength={256}
        error={emailError}
      />

      <PasswordField
        id={`${idPrefix}-password`}
        name="password"
        label="Parola"
        value={password}
        onChange={(next) => {
          setPassword(next);
          if (serverFieldErrors['password']) {
            setServerFieldErrors((prev) => {
              const copy = { ...prev };
              delete copy['password'];
              return copy;
            });
          }
        }}
        onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
        autoComplete="current-password"
        enterKeyHint="done"
        required
        disabled={submitting || previewDisabled}
        labelRight={passwordLabelRight}
        error={passwordError}
      />

      <TurnstileWidget
        action="login"
        active={captchaRequired}
        resetCounter={turnstileResetCounter}
        onTokenChange={setTurnstileToken}
      />

      <Button
        type="submit"
        variant="primary"
        fullWidth
        loading={submitting}
        loadingText="Giriş yapılıyor..."
        disabled={previewDisabled}
      >
        {submitLabel}
      </Button>
    </form>
  );
}
