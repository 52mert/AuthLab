import { appConfig } from '../config/env';
import { sessionStore } from '../auth/sessionStore';
import type {
  AcceptedResponse,
  ChangePasswordRequest,
  ConfirmEmailRequest,
  EmailRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  SessionTokenResponse,
  UserProfile,
} from '../auth/types';
import { apiRequest, webLock } from './httpClient';

function authUrl(path: string): string {
  return `${appConfig.authApiBase}${path}`;
}

let browserMode = false;
export function enableBrowserSession() { browserMode = true; }

export const authApi = {
  async register(request: RegisterRequest, turnstileToken?: string): Promise<AcceptedResponse> {
    const payload: RegisterRequest = {
      displayName: request.displayName.trim(),
      email: request.email.trim(),
      password: request.password,
    };
    const res = await apiRequest<AcceptedResponse | undefined>({
      method: 'POST',
      url: authUrl('/register'),
      body: payload,
      ...(turnstileToken ? { turnstileToken } : {}),
    });
    return res ?? {};
  },

  async resendConfirmation(request: EmailRequest, turnstileToken?: string): Promise<AcceptedResponse> {
    const res = await apiRequest<AcceptedResponse | undefined>({
      method: 'POST',
      url: authUrl('/resend-confirmation'),
      body: { email: request.email.trim() },
      ...(turnstileToken ? { turnstileToken } : {}),
    });
    return res ?? {};
  },

  async confirmEmail(request: ConfirmEmailRequest): Promise<void> {
    await apiRequest<void>({
      method: 'POST',
      url: authUrl('/confirm-email'),
      body: {
        email: request.email.trim(),
        code: request.code.trim(),
      },
    });
  },

  async login(request: LoginRequest, turnstileToken?: string): Promise<SessionTokenResponse> {
    // Giriş hatasında eski oturum verisini bırakma: deneme başlamadan mevcut oturumu temizle.
    sessionStore.clear();
    try {
      const send = () => apiRequest<SessionTokenResponse>({
        method: 'POST',
        url: authUrl(browserMode ? '/web/login' : '/login'),
        web: browserMode,
        body: {
          email: request.email.trim(),
          password: request.password,
        },
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      const pair = await (browserMode ? webLock(send) : send());
      if (browserMode && (!pair.sessionId || !pair.accessToken || pair.refreshToken))
        throw new Error('Oturum yanıtı geçersiz.');
      sessionStore.setTokens(pair);
      return pair;
    } catch (error) {
      sessionStore.clear();
      throw error;
    }
  },

  async me(signal?: AbortSignal): Promise<UserProfile> {
    return apiRequest<UserProfile>({
      method: 'GET',
      url: authUrl('/me'),
      requiresAuth: true,
      ...(signal ? { signal } : {}),
    });
  },

  async logout(): Promise<void> {
    const sessionId = sessionStore.getSession()?.sessionId;
    if (sessionId) {
      await webLock(() => apiRequest<void>({
        method: 'POST', url: authUrl('/web/logout'), web: true, body: { sessionId },
      }));
      sessionStore.clear();
      return;
    }
    try {
      if (sessionStore.getSession()) {
        await apiRequest<void>({
          method: 'POST',
          url: authUrl('/logout'),
          requiresAuth: true,
        });
      }
    } finally {
      // Çıkışta yerel oturum her koşulda temizlenir.
      sessionStore.clear();
    }
  },

  async forgotPassword(request: EmailRequest, turnstileToken?: string): Promise<AcceptedResponse> {
    const res = await apiRequest<AcceptedResponse | undefined>({
      method: 'POST',
      url: authUrl('/forgot-password'),
      body: { email: request.email.trim() },
      ...(turnstileToken ? { turnstileToken } : {}),
    });
    return res ?? {};
  },

  async resetPassword(request: ResetPasswordRequest): Promise<void> {
    await apiRequest<void>({
      method: 'POST',
      url: authUrl('/reset-password'),
      body: {
        email: request.email.trim(),
        code: request.code.trim(),
        newPassword: request.newPassword,
      },
    });
  },

  async changePassword(request: ChangePasswordRequest): Promise<void> {
    await apiRequest<void>({
      method: 'POST',
      url: authUrl('/change-password'),
      body: {
        currentPassword: request.currentPassword,
        newPassword: request.newPassword,
      },
      requiresAuth: true,
    });
    // Parola değişikliğinde sunucu SecurityStamp'i yeniler; yerel oturum hemen temizlenir.
    sessionStore.clear();
  },
};
