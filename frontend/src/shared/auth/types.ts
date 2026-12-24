export type TurnstileAction = 'register' | 'forgot_password' | 'resend_confirmation' | 'login';

export interface SessionTokenResponse {
  readonly accessToken: string;
  readonly sessionId?: string;
  readonly refreshToken?: string | undefined;
  readonly expiresIn: number;
  readonly tokenType: string;
}

export interface MemorySession {
  readonly accessToken: string;
  readonly sessionId?: string;
  readonly refreshToken?: string | undefined;
  readonly expiresIn: number;
  readonly tokenType: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export type AccountRole = 'Owner' | 'Admin' | 'Moderator' | 'User';

export type SessionEndReason =
  | 'suspended'
  | 'role_changed'
  | 'admin_revoked'
  | 'session_replaced'
  | 'self_logout';

export interface SessionNotice {
  readonly tone: 'error' | 'warning' | 'info' | 'success';
  readonly text: string;
}

export interface UserProfile {
  readonly role: AccountRole;
  readonly adminLimit: number | null;
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly emailConfirmed: boolean;
}

export interface RegisterRequest {
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
}

export interface EmailRequest {
  readonly email: string;
}

export interface ConfirmEmailRequest {
  readonly email: string;
  readonly code: string;
}

export interface LoginRequest {
  readonly email: string;
  readonly password: string;
}

export interface RefreshRequest {
  readonly refreshToken: string;
}

export interface ResetPasswordRequest {
  readonly email: string;
  readonly code: string;
  readonly newPassword: string;
}

export interface ChangePasswordRequest {
  readonly currentPassword: string;
  readonly newPassword: string;
}

export interface AcceptedResponse {
  readonly message?: string;
}
