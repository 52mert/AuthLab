import type { AccountRole } from '../../shared/auth/types';
export type AdminUserStatusFilter = 'all' | 'suspended' | 'with-session' | 'without-session';

export interface AdminUserRow {
  readonly id: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly role: AccountRole;
  readonly emailConfirmed: boolean;
  readonly lockoutEnd: string | null;
  readonly isOnline?: boolean | null;
  readonly hasActiveSession?: boolean | null;
}

export interface AdminAuditEvent {
  readonly id: number;
  readonly actorName: string | null;
  readonly targetName: string | null;
  readonly actorId: string;
  readonly targetId: string;
  readonly action: string;
  readonly createdUtc: string;
}

export interface AdminAccount {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
}

export type UserAdminOperation =
  | 'suspend'
  | 'restore'
  | 'revoke-sessions'
  | 'grant-moderator'
  | 'remove-moderator';

export type SectionAccessState = 'loading' | 'allowed' | 'forbidden' | 'error';

export interface SectionProbe<T> {
  readonly access: SectionAccessState;
  readonly refreshing: boolean;
  readonly data: T;
  readonly error: string | null;
}
