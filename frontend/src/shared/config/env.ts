/**
 * Tekil frontend API ve herkese açık yapılandırma dosyası.
 * Gizli anahtarlar (Turnstile secret, OAuth client secret vb.) frontend'e kesinlikle eklenmez.
 * Not: Admin API adresi ayrı tree-shake edilebilir fonksiyondan okunur; böylece kullanıcı üretim
 * derlemesine yönetim yolları dahil edilmez.
 */

export interface AuthLabPublicConfig {
  readonly authApiBase: string;
  readonly turnstileSiteKey: string | null;
  readonly oauth: {
    readonly googleStartUrl: string | null;
    readonly githubStartUrl: string | null;
  };
}

function normalizeBase(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.replace(/\/+$/, '');
}

function normalizeOptionalPublicKey(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Yalnızca göreli yol (/...) veya https:// URL kabul eder; javascript: gibi güvensiz şemaları reddeder.
 */
export function sanitizeOAuthStartUrl(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function readEnv(env: Record<string, string | boolean | undefined>, key: string): string | undefined {
  const raw = env[key];
  return typeof raw === 'string' ? raw : undefined;
}

export function loadPublicConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): AuthLabPublicConfig {
  return {
    authApiBase: normalizeBase(readEnv(env, 'VITE_API_AUTH_BASE'), '/api/auth'),
    turnstileSiteKey: normalizeOptionalPublicKey(readEnv(env, 'VITE_TURNSTILE_SITE_KEY')),
    oauth: {
      googleStartUrl: sanitizeOAuthStartUrl(readEnv(env, 'VITE_OAUTH_GOOGLE_START_URL')),
      githubStartUrl: sanitizeOAuthStartUrl(readEnv(env, 'VITE_OAUTH_GITHUB_START_URL')),
    },
  };
}

export function getAdminApiBase(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): string {
  return normalizeBase(readEnv(env, 'VITE_API_ADMIN_BASE'), '/api/admin');
}

export const appConfig: AuthLabPublicConfig = loadPublicConfig();
