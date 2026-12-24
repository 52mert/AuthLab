import { useState, type FormEvent } from 'react';
import { authApi } from '../../shared/api/authApi';
import { isApiError } from '../../shared/api/httpClient';
import { appConfig } from '../../shared/config/env';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { TurnstileWidget } from '../../shared/components/TurnstileWidget';
import { validateEmail } from '../../shared/validation/passwordRules';

export function ResendConfirmation({ email }: { email: string }) {
  const [resendSubmitting, setResendSubmitting] = useState(false);
  const [resendSuccess, setResendSuccess] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendCaptchaRequired, setResendCaptchaRequired] = useState(
    Boolean(appConfig.turnstileSiteKey),
  );
  const [resendTurnstileToken, setResendTurnstileToken] = useState<string | null>(null);
  const [resendTurnstileReset, setResendTurnstileReset] = useState(0);

  async function handleResendSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resendSubmitting) return;

    setResendError(null);
    setResendSuccess(null);

    const targetEmail = email.trim();
    const err = validateEmail(targetEmail);
    if (err) {
      setResendError(err);
      return;
    }

    if (resendCaptchaRequired && appConfig.turnstileSiteKey && !resendTurnstileToken) {
      setResendError('Tekrar göndermek için güvenlik doğrulamasını tamamla.');
      return;
    }

    setResendSubmitting(true);
    try {
      await authApi.resendConfirmation(
        { email: targetEmail },
        resendTurnstileToken ?? undefined,
      );
      setResendSuccess(
        'Adres uygunsa yeni bir doğrulama bağlantısı gönderilecek. Gelen kutunu ve spam klasörünü kontrol et.',
      );

      if (resendCaptchaRequired) {
        setResendTurnstileReset((c) => c + 1);
      }
    } catch (error) {
      if (isApiError(error)) {
        if (error.kind === 'captcha_required') {
          setResendCaptchaRequired(true);
          setResendTurnstileReset((c) => c + 1);
          setResendError(error.message);
        } else {
          setResendError(error.message);
          if (resendCaptchaRequired) {
            setResendTurnstileReset((c) => c + 1);
          }
        }
      } else {
        setResendError('Tekrar gönderim sırasında beklenmeyen bir hata oluştu.');
      }
    } finally {
      setResendSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleResendSubmit} noValidate className="space-y-3">
      {resendError && <AlertBanner tone="error">{resendError}</AlertBanner>}
      {resendSuccess && <AlertBanner tone="info">{resendSuccess}</AlertBanner>}
      <TurnstileWidget
        action="resend_confirmation"
        active={resendCaptchaRequired}
        resetCounter={resendTurnstileReset}
        onTokenChange={setResendTurnstileToken}
      />
      <Button type="submit" variant="secondary" fullWidth loading={resendSubmitting} loadingText="Gönderiliyor...">
        Doğrulama bağlantısını tekrar gönder
      </Button>
    </form>
  );
}
