export interface PasswordRuleResult {
  readonly id: 'length' | 'uppercase' | 'lowercase' | 'digit' | 'special';
  readonly label: string;
  readonly passed: boolean;
}

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 50;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/**
 * AuthLab.Api Identity kurallarıyla birebir uyumlu parola değerlendirmesi:
 * - 12..128 karakter
 * - En az bir büyük harf (A-Z)
 * - En az bir küçük harf (a-z)
 * - En az bir rakam (0-9)
 * - En az bir özel karakter (alfanümerik olmayan)
 */
export function evaluatePasswordRules(password: string): readonly PasswordRuleResult[] {
  return [
    {
      id: 'length',
      label: '12–128 karakter uzunluğunda',
      passed: password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX,
    },
    {
      id: 'uppercase',
      label: 'En az bir büyük harf (A–Z)',
      passed: /[A-Z]/.test(password),
    },
    {
      id: 'lowercase',
      label: 'En az bir küçük harf (a–z)',
      passed: /[a-z]/.test(password),
    },
    {
      id: 'digit',
      label: 'En az bir rakam (0–9)',
      passed: /[0-9]/.test(password),
    },
    {
      id: 'special',
      label: 'En az bir özel karakter (!@#$% vb.)',
      passed: /[^A-Za-z0-9]/.test(password),
    },
  ];
}

export function isPasswordValid(password: string): boolean {
  return evaluatePasswordRules(password).every((rule) => rule.passed);
}

export function validateDisplayName(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < DISPLAY_NAME_MIN) {
    return 'Görünen ad zorunludur.';
  }
  if (trimmed.length > DISPLAY_NAME_MAX) {
    return `Görünen ad en fazla ${DISPLAY_NAME_MAX} karakter olabilir.`;
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'E-posta adresi zorunludur.';
  }
  if (trimmed.length > 256) {
    return 'E-posta adresi en fazla 256 karakter olabilir.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return 'Geçerli bir e-posta adresi gir (ör. ad@alanadi.com).';
  }
  return null;
}

export function isValidGuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}
