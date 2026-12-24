export interface FragmentCodeData {
  readonly email: string;
  readonly code: string;
  readonly fromFragment: boolean;
}

/**
 * İleride bağlantılı e-postalardan gelecek URL fragment (#email=...&code=...) değerlerini okur
 * ve hassas kodun adres çubuğunda veya geçmişte kalmaması için fragmenti anında temizler.
 * GET aşamasında hiçbir sunucu yazma isteği tetiklemez.
 */
export function consumeEmailCodeFragment(): FragmentCodeData {
  if (typeof window === 'undefined') {
    return { email: '', code: '', fromFragment: false };
  }

  const rawHash = window.location.hash;
  if (!rawHash || rawHash.length <= 1) {
    return { email: '', code: '', fromFragment: false };
  }

  const params = new URLSearchParams(rawHash.slice(1));
  const email = (params.get('email') ?? '').trim();
  const code = (params.get('code') ?? '').trim();
  const hasAny = params.has('email') || params.has('code');

  if (hasAny) {
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, '', cleanUrl);
  }

  return {
    email,
    code,
    // An email alone can prefill a resend request. Never combine a lone code with navigation state.
    fromFragment: email.length > 0,
  };
}
