import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { sessionStore } from '../shared/auth/sessionStore';
import { UserApp } from '../user/UserApp';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' } } : {}),
  });
}

describe('Kullanıcı uygulaması ekranları ve akışları', () => {
  it('Giriş ekranı OAuth yapılandırılmamışken harici butonları gizler ve tasarım önizlemesinde gösterir', async () => {
    const user = userEvent.setup();
    render(<UserApp />);

    expect(screen.getByRole('heading', { name: 'Tekrar hoş geldin' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Google ile devam et/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /GitHub ile devam et/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Yeni bağlantı iste' })).toHaveAttribute(
      'href',
      '/confirm-email',
    );

    const emailInput = screen.getByLabelText('E-posta');
    const passwordInput = screen.getByLabelText('Parola');
    expect(emailInput).toHaveAttribute('autocomplete', 'username');
    expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');

    // Parola göster/gizle kontrolü
    const toggleBtn = screen.getByRole('button', { name: 'Parolayı göster' });
    await user.click(toggleBtn);
    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Parolayı gizle' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('Tasarım önizlemesinde Google ve GitHub butonlarını kurulum bekliyor etiketiyle gösterir', () => {
    window.history.replaceState(null, '', '/design-preview');
    render(<UserApp />);

    const googleBtn = screen.getByRole('button', { name: /Google ile devam et/i });
    const githubBtn = screen.getByRole('button', { name: /GitHub ile devam et/i });
    expect(googleBtn).toBeDisabled();
    expect(githubBtn).toBeDisabled();
    expect(screen.getAllByText('Kurulum bekliyor')).toHaveLength(2);
    expect(screen.queryByText(/ChatGPT|Claude|SSO/i)).not.toBeInTheDocument();
  });

  it('403 CaptchaRequired dönen girişte Turnstile uyarısı gösterir', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'CaptchaRequired', action: 'login' }, 403)),
    );

    render(<UserApp />);
    await user.type(screen.getByLabelText('E-posta'), 'ornek@test.local');
    await user.type(screen.getByLabelText('Parola'), 'OrnekParola123!');
    await user.click(screen.getByRole('button', { name: 'Giriş yap' }));

    expect(
      await screen.findByText(/güvenlik doğrulamasını \(Turnstile\) tamamla/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Turnstile yapılandırması eksik/i)).toBeInTheDocument();
  });

  it('Kayıt ekranı canlı parola kurallarını değerlendirir, rol seçimi sunmaz ve 202 genel mesajı gösterir', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => jsonResponse({ message: 'If eligible...' }, 202));
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(null, '', '/register');
    render(<UserApp />);

    expect(screen.getByRole('heading', { name: 'Hesap oluştur' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Rol/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Görünen ad'), 'Ada Yılmaz');
    await user.type(screen.getByLabelText('E-posta'), 'ada@test.local');
    await user.type(screen.getByLabelText('Parola'), 'GucluParola123!');
    await user.click(screen.getByRole('button', { name: 'Hesap oluştur' }));

    expect(await screen.findByText(/adın ve parolan değişmez/i)).toBeInTheDocument();
    expect(screen.getByText('ada@test.local')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Doğrulama bağlantısını tekrar gönder' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/resend-confirmation',
      expect.objectContaining({ body: JSON.stringify({ email: 'ada@test.local' }) }));
    expect(await screen.findByText(/Adres uygunsa yeni bir doğrulama bağlantısı/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Şifremi unuttum' }));
    expect(screen.getByLabelText('E-posta')).toHaveValue('ada@test.local');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/register',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('E-posta doğrulama ekranı StrictMode altında fragmenti bir kez okur, adresten temizler ve GET aşamasında POST atmaz', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(
      null,
      '',
      '/confirm-email#email=ada%40test.local&code=%20%20UZUN_TOKEN_XYZ%20%20',
    );
    render(
      <StrictMode>
        <UserApp />
      </StrictMode>,
    );

    // Fragment temizlenmiş ve otomatik POST yapılmamış olmalı
    expect(window.location.hash).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    const emailInput = screen.getByLabelText('E-posta');
    expect(emailInput).toHaveValue('ada@test.local');
    expect(emailInput).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('Doğrulama kodu')).toBeNull();

    // Kullanıcı onayıyla POST gönderilir
    await user.click(screen.getByRole('button', { name: 'E-postayı doğrula' }));

    expect(await screen.findByRole('heading', { name: 'E-posta doğrulandı' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'ada@test.local',
      code: 'UZUN_TOKEN_XYZ',
    });
  });

  it('Geçersiz veya süresi dolmuş doğrulama bağlantısında ayrı hata ekranı ve yeni bağlantı talebi gösterir', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'InvalidOrExpiredConfirmationCode' }, 400));
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(
      null,
      '',
      '/confirm-email#email=ada%40test.local&code=BOZUK_BAGLANTI_KODU',
    );
    render(<UserApp />);

    expect(window.location.hash).toBe('');
    await user.click(screen.getByRole('button', { name: 'E-postayı doğrula' }));

    expect(
      await screen.findByRole('heading', { name: 'Bağlantı geçersiz veya süresi dolmuş' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Doğrulama bağlantısını tekrar gönder' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Doğrulama adresi')).toHaveValue('ada@test.local');
    expect(screen.queryByLabelText('Doğrulama kodu')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Doğrulama bağlantısı yoksa ya da eksikse yalnızca yeni bağlantı isteme akışı gösterir', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: 'accepted' }, 202));
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(null, '', '/confirm-email#email=ada%40test.local');
    render(<UserApp />);

    expect(window.location.hash).toBe('');
    expect(
      screen.getByRole('heading', { name: 'Yeni doğrulama bağlantısı iste' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'E-postayı doğrula' })).toBeNull();
    expect(screen.queryByLabelText('Doğrulama kodu')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const addressInput = screen.getByLabelText('Doğrulama adresi');
    expect(addressInput).toHaveValue('ada@test.local');
    await user.clear(addressInput);
    await user.type(addressInput, 'yeni@test.local');
    await user.click(screen.getByRole('button', { name: 'Doğrulama bağlantısını tekrar gönder' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/resend-confirmation',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'yeni@test.local' }) }),
    );
    expect(await screen.findByText(/Adres uygunsa yeni bir doğrulama bağlantısı/i)).toBeInTheDocument();
  });

  it('Şifremi unuttum ekranı 202 sonrası 60 saniyelik bekleme sayacı başlatır ve eski kod akışı sunmaz', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(jsonResponse({ message: 'Accepted' }, 202)),
      );

      window.history.replaceState(null, '', '/forgot-password');
      render(<UserApp />);

      expect(screen.queryByRole('button', { name: /Eski e-postadaki kodu kullan/i })).toBeNull();
      fireEvent.change(screen.getByLabelText('E-posta'), {
        target: { value: 'ada@test.local' },
      });
      await act(async () => {
        fireEvent.submit(screen.getByRole('button', { name: 'Bağlantı gönder' }).closest('form')!);
      });

      expect(screen.getByText(/Tekrar istemek için 60 sn bekle/i)).toBeInTheDocument();
      const submitBtn = screen.getByRole('button', { name: /Tekrar istemek için 60 sn bekle/i });
      expect(submitBtn).toBeDisabled();

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.getByText(/Tekrar istemek için 55 sn bekle/i)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Giriş sayfasına dön' })).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Profil ekranı /me çıktısını gösterir, sahte cihaz listesi üretmez ve parola değişikliğinde oturumu temizler', async () => {
    const user = userEvent.setup();
    sessionStore.setTokens({
      accessToken: 'valid-token',
      refreshToken: 'refresh_token_11111111111111111111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/me') {
          return jsonResponse(
            {
              id: '11111111-1111-1111-1111-111111111111',
              displayName: 'Deneme Kullanıcı', role: 'Moderator',
              email: 'deneme@test.local',
              emailConfirmed: true,
            },
            200,
          );
        }
        if (url === '/api/auth/change-password') {
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    window.history.replaceState(null, '', '/profile');
    render(<UserApp />);

    expect(await screen.findByText('Deneme Kullanıcı')).toBeInTheDocument();
    expect(screen.getByText('Moderatör')).toBeInTheDocument();
    expect(screen.getByText('deneme@test.local')).toBeInTheDocument();
    expect(screen.getByText('Doğrulandı')).toBeInTheDocument();
    expect(screen.queryByText(/Chrome|Windows|iPhone|Aktif cihazlar/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Mevcut parola'), 'EskiParola123!');
    await user.type(screen.getByLabelText('Yeni parola'), 'YeniParola123!');
    await user.click(screen.getByRole('button', { name: 'Parolayı değiştir' }));

    await waitFor(() => {
      expect(sessionStore.getSession()).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Tekrar hoş geldin' })).toBeInTheDocument();
  });

  it('Parola yenileme ekranı StrictMode altında fragmenti temizler, e-postayı salt okunur tutar, otomatik POST atmaz ve 400 hatasında ayrı ekran gösterir', async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'InvalidOrExpiredResetCodeOrPassword' }, 400));
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(
      null,
      '',
      '/reset-password#email=ada%40test.local&code=%20RESET_CODE_999%20',
    );
    render(
      <StrictMode>
        <UserApp />
      </StrictMode>,
    );

    expect(window.location.hash).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    const emailInput = screen.getByLabelText('E-posta');
    expect(emailInput).toHaveValue('ada@test.local');
    expect(emailInput).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('Sıfırlama kodu')).toBeNull();

    await user.type(screen.getByLabelText('Yeni parola'), 'YeniGuclu123!');
    await user.click(screen.getByRole('button', { name: 'Parolayı yenile' }));

    expect(
      await screen.findByRole('heading', { name: 'Parola yenilenemedi' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yeni bağlantı iste' })).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).code).toBe('RESET_CODE_999');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Parola yenileme bağlantısı yoksa ya da eksikse parola formu göstermez, yeni bağlantı isteme akışına yönlendirir', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(null, '', '/reset-password#email=ada%40test.local');
    render(<UserApp />);

    expect(window.location.hash).toBe('');
    expect(
      screen.getByRole('heading', { name: 'Parola yenileme bağlantısı gerekli' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Yeni parola')).toBeNull();
    expect(screen.queryByLabelText('Sıfırlama kodu')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Yeni bağlantı iste' }));
    expect(screen.getByRole('heading', { name: 'Şifremi unuttum' })).toBeInTheDocument();
    expect(screen.getByLabelText('E-posta')).toHaveValue('ada@test.local');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Giriş formu bekleyen istekte çift gönderime karşı koruma sağlar ve yanlış girişte kısa genel metin gösterir', async () => {
    const user = userEvent.setup();
    let resolveLogin!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<UserApp />);
    await user.type(screen.getByLabelText('E-posta'), 'ada@test.local');
    await user.type(screen.getByLabelText('Parola'), 'GucluParola123!');

    const submitBtn = screen.getByRole('button', { name: 'Giriş yap' });
    await user.click(submitBtn);
    await user.click(submitBtn);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(submitBtn).toBeDisabled();

    resolveLogin(jsonResponse({ error: 'InvalidCredentialsOrAccountUnavailable' }, 401));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Giriş yapılamadı. Bilgilerini kontrol et.');
    expect(alert).not.toHaveTextContent(/doğrulanmamış|kilitli/i);
  });

  it('429 bekleme mesajını yanlış giriş mesajından ayrı gösterir', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(null, { status: 429, headers: { 'Retry-After': '30' } }),
      ),
    );

    render(<UserApp />);
    await user.type(screen.getByLabelText('E-posta'), 'ada@test.local');
    await user.type(screen.getByLabelText('Parola'), 'GucluParola123!');
    await user.click(screen.getByRole('button', { name: 'Giriş yap' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Çok fazla istek gönderdin. Lütfen 30 saniye bekleyip tekrar dene.',
    );
    expect(alert).not.toHaveTextContent('Giriş yapılamadı');
  });

  it('Oturum durumuna göre adres çubuğunu /profile ve /login ile senkronize eder', async () => {
    sessionStore.setTokens({
      accessToken: 'valid-token',
      sessionId: '11111111-1111-1111-1111-111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            id: '11111111-1111-1111-1111-111111111111',
            displayName: 'Deneme',
            role: 'User',
            adminLimit: null,
            email: 'deneme@test.local',
            emailConfirmed: true,
          },
          200,
        ),
      ),
    );

    window.history.replaceState(null, '', '/login');
    render(<UserApp />);

    expect(await screen.findByRole('heading', { name: 'Hesap profili' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/profile');

    act(() => {
      sessionStore.clearWithNotice({
        tone: 'warning',
        text: 'Bu tarayıcıda yeni bir oturum açıldığı için bu sekmedeki oturum kapatıldı.',
      });
    });

    expect(await screen.findByRole('heading', { name: 'Tekrar hoş geldin' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
    expect(
      screen.getByText('Bu tarayıcıda yeni bir oturum açıldığı için bu sekmedeki oturum kapatıldı.'),
    ).toBeInTheDocument();
  });

  it('Profil parola değişikliğinde tekrar kullanılan parola için Türkçe uyarı gösterir ve oturumu korur', async () => {
    const user = userEvent.setup();
    sessionStore.setTokens({
      accessToken: 'valid-token',
      sessionId: '11111111-1111-1111-1111-111111111111',
      expiresIn: 900,
      tokenType: 'Bearer',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/me') {
          return jsonResponse(
            {
              id: '11111111-1111-1111-1111-111111111111',
              displayName: 'Deneme',
              role: 'User',
              adminLimit: null,
              email: 'deneme@test.local',
              emailConfirmed: true,
            },
            200,
          );
        }
        if (url === '/api/auth/change-password') {
          return jsonResponse({ error: 'PasswordReused' }, 400);
        }
        return new Response(null, { status: 404 });
      }),
    );

    window.history.replaceState(null, '', '/profile');
    render(<UserApp />);

    expect(await screen.findByRole('heading', { name: 'Hesap profili' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mevcut parola'), 'MevcutParola!2026');
    await user.type(screen.getByLabelText('Yeni parola'), 'EskiParola!2026');
    await user.click(screen.getByRole('button', { name: 'Parolayı değiştir' }));

    const alerts = await screen.findAllByRole('alert');
    expect(
      alerts.some((node) =>
        node.textContent?.includes('Mevcut parolanı veya önceki 2 parolanı tekrar kullanamazsın.'),
      ),
    ).toBe(true);
    expect(sessionStore.getSession()?.accessToken).toBe('valid-token');
  });

  it('Parola yenilemede tekrar kullanılan parola uyarısını formu kapatmadan gösterir', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'PasswordReused' }, 400)),
    );

    window.history.replaceState(null, '', '/reset-password#email=ada%40test.local&code=VALID_CODE');
    render(<UserApp />);

    await user.type(screen.getByLabelText('Yeni parola'), 'EskiParola!2026');
    await user.click(screen.getByRole('button', { name: 'Parolayı yenile' }));

    const alerts = await screen.findAllByRole('alert');
    expect(
      alerts.some((node) =>
        node.textContent?.includes('Mevcut parolanı veya önceki 2 parolanı tekrar kullanamazsın.'),
      ),
    ).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Parola yenilenemedi' })).toBeNull();
    expect(screen.getByLabelText('Yeni parola')).toBeInTheDocument();
  });
});
