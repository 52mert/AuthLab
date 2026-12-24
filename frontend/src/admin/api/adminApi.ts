import { apiRequest } from '../../shared/api/httpClient';
import { getAdminApiBase } from '../../shared/config/env';
import type {
  AdminAccount,
  AdminAuditEvent,
  AdminUserRow,
  AdminUserStatusFilter,
  UserAdminOperation,
} from './types';

function adminUrl(path: string): string {
  return `${getAdminApiBase()}${path}`;
}

export const adminApi = {
  async getUsers(
    page: number = 1,
    query = "",
    signal?: AbortSignal,
    status: AdminUserStatusFilter = 'all',
  ): Promise<readonly AdminUserRow[]> {
    const safePage = Math.max(1, Math.min(10000, Math.floor(page)));
    const statusQuery = status !== 'all' ? `&status=${encodeURIComponent(status)}` : '';
    const rows = await apiRequest<readonly AdminUserRow[] | undefined>({
      method: 'GET',
      url: adminUrl(
        `/users?page=${safePage}${query ? '&q=' + encodeURIComponent(query) : ''}${statusQuery}`,
      ),
      requiresAuth: true,
      isAdmin: true,
      ...(signal ? { signal } : {}),
    });
    return Array.isArray(rows) ? rows : [];
  },

  async getAudit(signal?: AbortSignal): Promise<readonly AdminAuditEvent[]> {
    const rows = await apiRequest<readonly AdminAuditEvent[] | undefined>({
      method: 'GET',
      url: adminUrl('/audit'),
      requiresAuth: true,
      isAdmin: true,
      ...(signal ? { signal } : {}),
    });
    return Array.isArray(rows) ? rows : [];
  },

  async getAdmins(signal?: AbortSignal): Promise<readonly AdminAccount[]> {
    const rows = await apiRequest<readonly AdminAccount[] | undefined>({
      method: 'GET',
      url: adminUrl('/admins'),
      requiresAuth: true,
      isAdmin: true,
      ...(signal ? { signal } : {}),
    });
    return Array.isArray(rows) ? rows : [];
  },

  async manageUser(id: string, operation: UserAdminOperation): Promise<void> {
    await apiRequest<void>({
      method: 'POST',
      url: adminUrl(`/users/${encodeURIComponent(id)}/${operation}`),
      requiresAuth: true,
      isAdmin: true,
    });
  },

  async grantAdmin(id: string): Promise<void> {
    await apiRequest<void>({
      method: 'POST',
      url: adminUrl(`/admins/${encodeURIComponent(id)}`),
      requiresAuth: true,
      isAdmin: true,
    });
  },

  async removeAdmin(id: string): Promise<void> {
    await apiRequest<void>({
      method: 'DELETE',
      url: adminUrl(`/admins/${encodeURIComponent(id)}`),
      requiresAuth: true,
      isAdmin: true,
    });
  },
};
