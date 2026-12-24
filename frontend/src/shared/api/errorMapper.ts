import { mapSessionEndReason } from '../auth/sessionStore';
import type { SessionNotice, TurnstileAction } from '../auth/types';

export type ApiErrorKind =
  | 'captcha_required'
  | 'validation'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'admin_limit_reached'
  | 'rate_limited'
  | 'network'
  | 'server';

export interface ApiError {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly message: string;
  readonly code?: string;
  readonly captchaAction?: TurnstileAction;
  readonly fieldErrors?: Readonly<Record<string, string>>;
  readonly retryAfterSeconds?: number;
  readonly adminLimit?: number;
  readonly sessionNotice?: SessionNotice;
}

export class AuthLabApiError extends Error implements ApiError {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly code?: string;
  readonly captchaAction?: TurnstileAction;
  readonly fieldErrors?: Readonly<Record<string, string>>;
  readonly retryAfterSeconds?: number;
  readonly adminLimit?: number;
  readonly sessionNotice?: SessionNotice;

  constructor(details: ApiError) {
    super(details.message);
    this.name = 'AuthLabApiError';
    this.kind = details.kind;
    this.status = details.status;
    if (details.code !== undefined) this.code = details.code;
    if (details.captchaAction !== undefined) this.captchaAction = details.captchaAction;
    if (details.fieldErrors !== undefined) this.fieldErrors = details.fieldErrors;
    if (details.retryAfterSeconds !== undefined) this.retryAfterSeconds = details.retryAfterSeconds;
    if (details.adminLimit !== undefined) this.adminLimit = details.adminLimit;
    if (details.sessionNotice !== undefined) this.sessionNotice = details.sessionNotice;
  }
}

const VALID_CAPTCHA_ACTIONS: ReadonlySet<string> = new Set([
  'register',
  'forgot_password',
  'resend_confirmation',
  'login',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeFieldKey(rawKey: string): string {
  const cleaned = rawKey.replace(/^\$\./, '').trim();
  if (!cleaned) return '_form';
  const lower = cleaned.toLowerCase();
  switch (lower) {
    case 'displayname':
      return 'displayName';
    case 'email':
      return 'email';
    case 'password':
      return 'password';
    case 'newpassword':
      return 'newPassword';
    case 'currentpassword':
      return 'currentPassword';
    case 'code':
      return 'code';
    case 'refreshtoken':
      return 'refreshToken';
    default:
      return cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  }
}

const IDENTITY_ERROR_MESSAGES: Readonly<Record<string, { field?: string; message: string }>> = {
  DisplayNameRequired: { field: 'displayName', message: 'Görünen ad boş olamaz.' },
  PasswordTooShort: { field: 'password', message: 'Parola en az 12 karakter olmalıdır.' },
  PasswordRequiresNonAlphanumeric: {
    field: 'password',
    message: 'Parola en az bir özel karakter içermelidir.',
  },
  PasswordRequiresDigit: { field: 'password', message: 'Parola en az bir rakam içermelidir.' },
  PasswordRequiresLower: { field: 'password', message: 'Parola en az bir küçük harf içermelidir.' },
  PasswordRequiresUpper: { field: 'password', message: 'Parola en az bir büyük harf içermelidir.' },
  PasswordRequiresUniqueChars: {
    field: 'password',
    message: 'Parola yeterli sayıda farklı karakter içermelidir.',
  },
  InvalidEmail: { field: 'email', message: 'Geçerli bir e-posta adresi gir.' },
  InvalidUserName: { field: 'email', message: 'E-posta biçimi geçersiz.' },
  PasswordMismatch: { field: 'currentPassword', message: 'Mevcut parola hatalı.' },
  InvalidOrExpiredConfirmationCode: {
    field: 'code',
    message: 'Doğrulama kodu geçersiz veya süresi dolmuş.',
  },
  InvalidOrExpiredResetCodeOrPassword: {
    message: 'Sıfırlama kodu geçersiz/süresi dolmuş veya yeni parola kurallara uymuyor.',
  },
  InvalidPasswordChange: {
    message: 'Mevcut parola hatalı veya yeni parola kurallara uymuyor.',
  },
  PasswordReused: {
    field: 'newPassword',
    message: 'Mevcut parolanı veya önceki 2 parolanı tekrar kullanamazsın.',
  },
};

function localizeValidationMessage(fieldKey: string, rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('required')) {
    switch (fieldKey) {
      case 'displayName':
        return 'Görünen ad zorunludur.';
      case 'email':
        return 'E-posta adresi zorunludur.';
      case 'password':
        return 'Parola zorunludur.';
      case 'currentPassword':
        return 'Mevcut parola zorunludur.';
      case 'newPassword':
        return 'Yeni parola zorunludur.';
      case 'code':
        return 'Doğrulama veya sıfırlama kodu zorunludur.';
      default:
        return 'Bu alan zorunludur.';
    }
  }
  if (lower.includes('not a valid e-mail') || lower.includes('email')) {
    return 'Geçerli bir e-posta adresi gir.';
  }
  if (lower.includes('minimum length') || lower.includes('maximum length') || lower.includes('string with a')) {
    switch (fieldKey) {
      case 'displayName':
        return 'Görünen ad 1 ile 50 karakter arasında olmalıdır.';
      case 'password':
      case 'newPassword':
        return 'Parola 12 ile 128 karakter arasında olmalıdır.';
      case 'currentPassword':
        return 'Parola en fazla 128 karakter olabilir.';
      case 'email':
        return 'E-posta en fazla 256 karakter olabilir.';
      case 'code':
        return 'Kod uzunluğu geçersiz.';
      default:
        return 'Alan uzunluğu geçerli sınırlar dışında.';
    }
  }
  return 'Girilen değer geçersiz. Lütfen kontrol et.';
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const parsed = Number.parseInt(headerValue, 10);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  const targetDate = Date.parse(headerValue);
  if (!Number.isNaN(targetDate)) {
    const diff = Math.ceil((targetDate - Date.now()) / 1000);
    if (diff > 0) return diff;
  }
  return undefined;
}

export function mapHttpError(
  status: number,
  body: unknown,
  options: { isAdmin?: boolean; retryAfterHeader?: string | null; sessionNotice?: SessionNotice } = {},
): AuthLabApiError {
  const obj = asRecord(body);
  const errorCode = typeof obj?.['error'] === 'string' ? obj['error'] : undefined;

  // 1. ÖNCELİK: 403 CaptchaRequired her zaman diğer 403 durumlarından önce işlenir.
  if (status === 403 && errorCode === 'CaptchaRequired') {
    const rawAction = typeof obj?.['action'] === 'string' ? obj['action'] : undefined;
    const captchaAction =
      rawAction && VALID_CAPTCHA_ACTIONS.has(rawAction) ? (rawAction as TurnstileAction) : undefined;
    return new AuthLabApiError({
      kind: 'captcha_required',
      status: 403,
      code: 'CaptchaRequired',
      ...(captchaAction !== undefined ? { captchaAction } : {}),
      message: 'Devam etmek için güvenlik doğrulamasını (Turnstile) tamamla.',
    });
  }

  // 2. 400 Bad Request — 4 farklı C# gövde biçimini destekler
  if (status === 400) {
    const fieldErrors: Record<string, string> = {};

    // Şekil A: { error: "..." }
    if (errorCode) {
      const mapped = IDENTITY_ERROR_MESSAGES[errorCode];
      if (mapped) {
        if (mapped.field) fieldErrors[mapped.field] = mapped.message;
        return new AuthLabApiError({
          kind: 'validation',
          status: 400,
          code: errorCode,
          ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
          message: mapped.message,
        });
      }
      return new AuthLabApiError({
        kind: 'validation',
        status: 400,
        code: errorCode,
        message: 'İstek doğrulanamadı. Lütfen bilgilerini kontrol et.',
      });
    }

    // Şekil B: { errors: string[] } (AuthController.Register Identity hata kodları)
    if (Array.isArray(obj?.['errors'])) {
      const codes = obj['errors'].filter((item): item is string => typeof item === 'string');
      const messages: string[] = [];
      for (const code of codes) {
        const mapped = IDENTITY_ERROR_MESSAGES[code];
        const msg = mapped?.message ?? 'Girilen değer güvenlik kurallarına uymuyor.';
        messages.push(msg);
        if (mapped?.field && !fieldErrors[mapped.field]) {
          fieldErrors[mapped.field] = msg;
        }
      }
      return new AuthLabApiError({
        kind: 'validation',
        status: 400,
        ...(codes[0] !== undefined ? { code: codes[0] } : {}),
        ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
        message:
          messages.length > 0
            ? messages.join(' ')
            : 'Form alanlarını kontrol edip tekrar dene.',
      });
    }

    // Şekil C: ValidationProblemDetails { errors: Record<string, string[]> }
    const problemErrors = asRecord(obj?.['errors']);
    if (problemErrors) {
      for (const [rawKey, rawList] of Object.entries(problemErrors)) {
        const key = normalizeFieldKey(rawKey);
        const firstMsg = Array.isArray(rawList) && typeof rawList[0] === 'string' ? rawList[0] : '';
        if (!fieldErrors[key]) {
          fieldErrors[key] = localizeValidationMessage(key, firstMsg);
        }
      }
      const firstSummary = Object.values(fieldErrors)[0];
      return new AuthLabApiError({
        kind: 'validation',
        status: 400,
        ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
        message: firstSummary ?? 'Lütfen formdaki alan hatalarını düzelt.',
      });
    }

    // Şekil D: Boş 400 gövdesi (ör. geçersiz sayfa numarası)
    return new AuthLabApiError({
      kind: 'validation',
      status: 400,
      message: 'Geçersiz istek parametreleri. Lütfen bilgileri kontrol et.',
    });
  }

  // 3. 401 Unauthorized
  if (status === 401) {
    const sessionNotice =
      (errorCode === 'SessionEnded' ? mapSessionEndReason(obj?.['reason']) : null) ??
      options.sessionNotice ??
      null;
    if (sessionNotice) {
      return new AuthLabApiError({
        kind: 'unauthorized',
        status: 401,
        ...(errorCode !== undefined ? { code: errorCode } : {}),
        sessionNotice,
        message: sessionNotice.text,
      });
    }
    if (errorCode === 'InvalidCredentialsOrAccountUnavailable') {
      return new AuthLabApiError({
        kind: 'unauthorized',
        status: 401,
        code: errorCode,
        message: 'Giriş yapılamadı. Bilgilerini kontrol et.',
      });
    }
    if (errorCode === 'InvalidRefreshToken') {
      return new AuthLabApiError({
        kind: 'unauthorized',
        status: 401,
        code: errorCode,
        message: 'Oturumun yenilenemedi. Güvenlik için tekrar giriş yap.',
      });
    }
    return new AuthLabApiError({
      kind: 'unauthorized',
      status: 401,
      ...(errorCode !== undefined ? { code: errorCode } : {}),
      message: 'Kimlik doğrulama gerekiyor veya oturumun süresi dolmuş. Lütfen tekrar giriş yap.',
    });
  }

  // 4. 403 Forbidden (CaptchaRequired dışındaki yetki reddi)
  if (status === 403) {
    return new AuthLabApiError({
      kind: 'forbidden',
      status: 403,
      ...(errorCode !== undefined ? { code: errorCode } : {}),
      message: options.isAdmin
        ? 'Bu işlem için yetkin yok veya hedef hesap (Owner/Admin) koruma altında.'
        : 'Bu işlem için yetkin yok veya mevcut oturumun geçersiz kılınmış.',
    });
  }

  // 5. 404 Not Found
  if (status === 404) {
    return new AuthLabApiError({
      kind: 'not_found',
      status: 404,
      message: options.isAdmin
        ? 'Hedef kayıt bulunamadı veya yerel yönetim sunucusuna yalnızca loopback üzerinden erişilebilir.'
        : 'İstenen kaynak bulunamadı.',
    });
  }

  // 6. 409 Conflict (AdminLimitReached özel durumu dahil)
  if (status === 409) {
    if (errorCode === 'AdminLimitReached') {
      const rawLimit = typeof obj?.['limit'] === 'number' ? obj['limit'] : 10;
      return new AuthLabApiError({
        kind: 'admin_limit_reached',
        status: 409,
        code: 'AdminLimitReached',
        adminLimit: rawLimit,
        message: `Ek admin sınırına ulaşıldı (Owner hariç en fazla ${rawLimit} ek admin). Yeni ek admin atamak için önce mevcut bir ek adminin yetkisini kaldır.`,
      });
    }
    if (errorCode === 'PasswordChangeConflict') {
      return new AuthLabApiError({
        kind: 'conflict',
        status: 409,
        code: errorCode,
        message: 'Parola işlemi başka bir istekle çakıştı. Lütfen tekrar dene.',
      });
    }
    return new AuthLabApiError({
      kind: 'conflict',
      status: 409,
      ...(errorCode !== undefined ? { code: errorCode } : {}),
      message: options.isAdmin
        ? 'İşlem mevcut hesap durumuyla çakışıyor (kendi hesabına işlem yapılamaz veya hedef hesabın doğrulama/kilit/rol durumu bu işlem için uygun değil).'
        : 'İşlem mevcut durumla çakıştığı için tamamlanamadı.',
    });
  }

  // 7. 429 Too Many Requests
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfter(options.retryAfterHeader ?? null);
    return new AuthLabApiError({
      kind: 'rate_limited',
      status: 429,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      message:
        retryAfterSeconds !== undefined
          ? `Çok fazla istek gönderdin. Lütfen ${retryAfterSeconds} saniye bekleyip tekrar dene.`
          : 'Çok fazla istek gönderdin. Lütfen bir dakika kadar bekleyip tekrar dene.',
    });
  }

  return new AuthLabApiError({
    kind: 'server',
    status,
    ...(errorCode !== undefined ? { code: errorCode } : {}),
    message: 'Sunucu tarafında beklenmeyen bir hata oluştu. Lütfen biraz sonra tekrar dene.',
  });
}

export function mapNetworkError(): AuthLabApiError {
  return new AuthLabApiError({
    kind: 'network',
    status: 0,
    message:
      'Sunucuya bağlanılamadı. Ağ bağlantını, yerel API sürecinin çalıştığını ve HTTPS geliştirme sertifikasının güvenildiğini kontrol et.',
  });
}
