import { useId, useEffect, useState } from 'react';
import { isApiError } from '../../shared/api/httpClient';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { adminApi } from '../api/adminApi';
import type { AdminUserRow, AdminUserStatusFilter, UserAdminOperation } from '../api/types';

const STATUS_FILTER_LABELS: Readonly<Record<AdminUserStatusFilter, string>> = {
  all: 'Tümü',
  suspended: 'Askıda',
  'with-session': 'Oturum açık',
  'without-session': 'Oturum yok',
};

export interface UsersSectionProps {
  readonly adminLimit: number;
  readonly query: string;
  readonly statusFilter: AdminUserStatusFilter;
  readonly canViewSessions: boolean;
  readonly onSearch: (term: string) => void;
  readonly onStatusChange: (status: AdminUserStatusFilter) => void;
  readonly users: readonly AdminUserRow[];
  readonly page: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly currentUserId: string;
  readonly canManageUsers: boolean;
  readonly canGrantAdmin: boolean;
  readonly knownAdminIds: ReadonlySet<string>;
  readonly onPageChange: (nextPage: number) => void;
  readonly onRefresh: () => Promise<void> | void;
  readonly onMutationSuccess: (message: string) => Promise<void> | void;
}

type PendingRowAction =
  | {
      readonly kind: 'user-op';
      readonly user: AdminUserRow;
      readonly operation: UserAdminOperation;
    }
  | {
      readonly kind: 'grant-admin';
      readonly user: AdminUserRow;
    };

interface ActionDescriptor {
  readonly title: string;
  readonly confirmLabel: string;
  readonly outcome: string;
  readonly successMessage: string;
  readonly destructive: boolean;
}

function describeAction(action: PendingRowAction, adminLimit: number): ActionDescriptor {
  if (action.kind === 'grant-admin') {
    return {
      title: 'Ek Admin yetkisi verilsin mi?',
      confirmLabel: 'Admin yap',
      outcome:
        `Hedef kullanıcıya Ek Admin yetkisi verilir (Owner hariç en fazla ${adminLimit} ek admin). Varsa Moderatör yetkisi kaldırılır, kullanıcının tüm aktif oturumları kapatılır ve yönetim kaydı oluşturulur.`,
      successMessage: `${action.user.displayName} için Ek Admin yetkisi verildi.`,
      destructive: false,
    };
  }

  switch (action.operation) {
    case 'suspend':
      return {
        title: 'Kullanıcı askıya alınsın mı?',
        confirmLabel: 'Askıya al',
        outcome:
          'Hesap süresiz olarak askıya alınır, kullanıcının yeni giriş yapması engellenir, tüm aktif oturumları kapatılır ve işlem yönetim kayıtlarına yazılır.',
        successMessage: `${action.user.displayName} askıya alındı ve oturumları kapatıldı.`,
        destructive: true,
      };
    case 'restore':
      return {
        title: 'Kullanıcı askıdan çıkarılsın mı?',
        confirmLabel: 'Askıdan çıkar',
        outcome:
          'Hesabın süresiz askı durumu kaldırılır, hatalı giriş sayacı sıfırlanır, önceki oturumlar iptal edilir ve işlem yönetim kayıtlarına yazılır.',
        successMessage: `${action.user.displayName} askıdan çıkarıldı.`,
        destructive: false,
      };
    case 'revoke-sessions':
      return {
        title: 'Tüm oturumlar kapatılsın mı?',
        confirmLabel: 'Oturumları kapat',
        outcome:
          'Kullanıcının tüm aktif erişim ve yenileme oturumları geçersiz kılınır; tekrar giriş yapması gerekir.',
        successMessage: `${action.user.displayName} için tüm aktif oturumlar kapatıldı.`,
        destructive: true,
      };
    case 'grant-moderator':
      return {
        title: 'Moderatör yetkisi verilsin mi?',
        confirmLabel: 'Moderatör yap',
        outcome:
          'Kullanıcıya Moderatör yetkisi verilir. Rol değişimi nedeniyle kullanıcının mevcut tüm oturumları kapatılır ve denetim kaydı oluşturulur.',
        successMessage: `${action.user.displayName} için Moderatör yetkisi verildi.`,
        destructive: false,
      };
    case 'remove-moderator':
      return {
        title: 'Moderatör yetkisi kaldırılsın mı?',
        confirmLabel: 'Moderatörlüğü kaldır',
        outcome:
          'Kullanıcının Moderatör yetkisi kaldırılır, hesabı korunur ve rol değişimi nedeniyle mevcut tüm oturumları kapatılır.',
        successMessage: `${action.user.displayName} için Moderatör yetkisi kaldırıldı.`,
        destructive: true,
      };
  }
}

function getLockoutStatus(lockoutEnd: string | null): {
  kind: 'active' | 'suspended' | 'temp_locked';
  label: string;
  detail?: string;
} {
  if (!lockoutEnd) {
    return { kind: 'active', label: 'Aktif' };
  }
  const parsed = new Date(lockoutEnd);
  if (Number.isNaN(parsed.getTime())) {
    return { kind: 'active', label: 'Aktif' };
  }
  if (parsed.getUTCFullYear() >= 9999) {
    return { kind: 'suspended', label: 'Askıda' };
  }
  if (parsed.getTime() > Date.now()) {
    return {
      kind: 'temp_locked',
      label: 'Geçici kilitli',
      detail: parsed.toLocaleString('tr-TR'),
    };
  }
  return { kind: 'active', label: 'Aktif' };
}

export function UsersSection({
  users, query, statusFilter, canViewSessions, onSearch, onStatusChange, adminLimit,
  page,
  loading,
  error,
  currentUserId,
  canManageUsers,
  canGrantAdmin,
  knownAdminIds,
  onPageChange,
  onRefresh,
  onMutationSuccess,
}: UsersSectionProps) {
  const captionId = useId();
  const [pageQuery, setPageQuery] = useState(query);
  useEffect(() => setPageQuery(query), [query]);
  const [pendingAction, setPendingAction] = useState<PendingRowAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function executePendingAction() {
    if (!pendingAction || actionBusy || loading || !canManageUsers || (pendingAction.kind === 'grant-admin' && !canGrantAdmin)) return;
    setActionBusy(true);
    setActionError(null);
    const descriptor = describeAction(pendingAction, adminLimit);

    try {
      if (pendingAction.kind === 'grant-admin') {
        await adminApi.grantAdmin(pendingAction.user.id);
      } else {
        await adminApi.manageUser(pendingAction.user.id, pendingAction.operation);
      }
      setPendingAction(null);
      await onMutationSuccess(descriptor.successMessage);
    } catch (err) {
      setPendingAction(null);
      setActionError(
        isApiError(err) ? err.message : 'İşlem uygulanırken beklenmeyen bir hata oluştu.',
      );
    } finally {
      setActionBusy(false);
    }
  }

  const hasNextPage = users.length === 25 && page < 10000;
  const activeDescriptor = pendingAction ? describeAction(pendingAction, adminLimit) : null;

  return (
    <section aria-labelledby={captionId} className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id={captionId} className="m-0 text-base font-semibold text-[var(--al-text-primary)]">
            Kullanıcılar
          </h2>
          <p className="m-0 mt-0.5 text-xs text-[var(--al-text-secondary)]">
            Sayfa {page} · Bu sayfada {users.length} kayıt gösteriliyor (sayfa başına en fazla 25)
          </p>
        </div>

        <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (!loading && !actionBusy) onSearch(pageQuery.trim());
        }}>
          <select
            aria-label="Durum filtresi"
            value={statusFilter}
            disabled={loading || actionBusy}
            onChange={(event) => {
              const next = event.target.value as AdminUserStatusFilter;
              if (!canViewSessions && next !== 'all' && next !== 'suspended') return;
              onStatusChange(next);
            }}
            className="min-h-[44px] rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-input)] px-3 text-sm text-[var(--al-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="all">Tümü</option>
            <option value="suspended">Askıya alınanlar</option>
            {canViewSessions ? (
              <>
                <option value="with-session">Oturum açık</option>
                <option value="without-session">Oturum yok</option>
              </>
            ) : null}
          </select>
          <input type="search" maxLength={256} value={pageQuery}
            aria-label="Tüm kullanıcılarda ara"
            placeholder={canManageUsers ? 'Ad, e-posta veya ID' : 'Ad veya ID'}
            onChange={(e) => setPageQuery(e.target.value)}
            className="min-h-[44px] min-w-0 w-full sm:w-64 rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-input)] px-3 text-sm" />
          <Button type="submit" disabled={loading || actionBusy}>Ara</Button>
          {query && <Button type="button" variant="secondary" disabled={loading || actionBusy}
            onClick={() => onSearch('')}>Temizle</Button>}
          <Button type="button" variant="secondary" disabled={loading || actionBusy}
            onClick={() => void onRefresh()}>Yenile</Button>
        </form>
      </div>

      <div role="status" className="text-xs break-all text-[var(--al-text-secondary)]">
        {loading ? 'Liste güncelleniyor…' : query ? `Arama sonucu · ${query}` : 'Tüm kullanıcılar'}
        {statusFilter !== 'all' ? ` · Filtre: ${STATUS_FILTER_LABELS[statusFilter]}` : ''}
        {canGrantAdmin && ` · ${knownAdminIds.size}/${adminLimit} Admin`}
      </div>

      {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}
      {actionError ? <AlertBanner tone="error">{actionError}</AlertBanner> : null}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="al-table-region"
      >
        <table className="al-table">
          <thead>
            <tr>
              <th scope="col">Görünen ad</th>
              <th scope="col">Kimlik (ID)</th>
              <th scope="col">E-posta</th>
              <th scope="col">Durum</th>
              {canViewSessions ? <th scope="col">Oturum ve bağlantı</th> : null}
              {canManageUsers ? <th scope="col">İşlemler</th> : null}
            </tr>
          </thead>
          <tbody>
            {loading && users.length === 0 ? (
              <tr>
                <td colSpan={4 + (canViewSessions ? 1 : 0) + (canManageUsers ? 1 : 0)} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  Kullanıcılar yükleniyor...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={4 + (canViewSessions ? 1 : 0) + (canManageUsers ? 1 : 0)} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  {query
                    ? 'Arama ölçütüne uyan kullanıcı bulunamadı.'
                    : statusFilter !== 'all'
                      ? 'Bu filtreye uyan kullanıcı bulunamadı.'
                      : 'Bu sayfada kullanıcı kaydı yok.'}
                </td>
              </tr>
            ) : (
              users.map((user) => {
                const status = getLockoutStatus(user.lockoutEnd);
                const isSelf = user.id === currentUserId;
                const isKnownAdmin = user.role === 'Admin' || knownAdminIds.has(user.id);
                const eligible = user.emailConfirmed && status.kind === 'active';

                return (
                  <tr key={user.id}>
                    <th scope="row" data-label="Görünen ad">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[var(--al-text-primary)] break-words">
                          {user.displayName}
                        </span>
                        {isSelf ? (
                          <span className="rounded border border-[var(--al-info-border)] bg-[var(--al-info-bg)] px-1.5 py-0.5 text-[11px] text-[var(--al-info)]">
                            Siz
                          </span>
                        ) : null}
                        <span className="rounded bg-[var(--al-accent-soft)] px-2 py-1 text-xs text-[var(--al-accent-bright)]">
                          {user.role === 'Moderator' ? 'Moderatör' : user.role === 'User' ? 'Kullanıcı' : user.role}
                        </span>
                      </div>
                    </th>
                    <td data-label="Kimlik (ID)">
                      <code className="font-mono-code text-xs text-[var(--al-text-secondary)] break-all lg:whitespace-nowrap">
                        {user.id}
                      </code>
                    </td>
                    <td data-label="E-posta">
                      {user.email && <div className="mb-1 break-all">{user.email}</div>}
                      <span
                        className={`inline-flex w-fit items-center rounded border px-2 py-0.5 text-xs font-medium ${
                          user.emailConfirmed
                            ? 'border-[var(--al-success-border)] bg-[var(--al-success-bg)] text-[var(--al-success)]'
                            : 'border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] text-[var(--al-warning)]'
                        }`}
                      >
                        {user.emailConfirmed ? 'Doğrulandı' : 'Doğrulanmadı'}
                      </span>
                    </td>
                    <td data-label="Durum">
                      <div className="flex flex-col gap-0.5">
                        <span
                          className={`inline-flex w-fit items-center rounded border px-2 py-0.5 text-xs font-medium ${
                            status.kind === 'active'
                              ? 'border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] text-[var(--al-text-primary)]'
                              : status.kind === 'suspended'
                                ? 'border-[var(--al-danger-border)] bg-[var(--al-danger-bg)] text-[var(--al-danger)]'
                                : 'border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] text-[var(--al-warning)]'
                          }`}
                        >
                          {status.label}
                        </span>
                        {status.detail ? (
                          <span className="text-[11px] text-[var(--al-text-muted)] tabular-nums">
                            Bitiş: {status.detail}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    {canViewSessions ? (
                      <td data-label="Oturum ve bağlantı">
                        {typeof user.hasActiveSession === 'boolean' ? (
                          <span
                            className={`inline-flex w-fit items-center rounded border px-2 py-0.5 text-xs font-medium ${
                              user.hasActiveSession
                                ? 'border-[var(--al-success-border)] bg-[var(--al-success-bg)] text-[var(--al-success)]'
                                : 'border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] text-[var(--al-text-secondary)]'
                            }`}
                          >
                            {user.hasActiveSession ? 'Oturum açık' : 'Oturum yok'}
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--al-text-muted)]">—</span>
                        )}
                        {typeof user.isOnline === 'boolean' && (
                          <div className="mt-1 text-xs" title="Son 30 saniyede görünür bir sekmeden alınan oturum sinyali">
                            {user.isOnline ? '● Çevrimiçi' : 'Çevrimdışı'}
                          </div>
                        )}
                      </td>
                    ) : null}
                    {canManageUsers ? (
                      <td data-label="İşlemler">
                        {isSelf ? (
                          <span className="text-xs text-[var(--al-text-muted)]">
                            Kendi hesabın korunur
                          </span>
                        ) : user.role === 'Owner' ? (
                          <span>Owner hesabı korunur</span>
                        ) : isKnownAdmin ? (
                          <span className="text-xs text-[var(--al-text-muted)]">
                            {canGrantAdmin ? 'Ek Adminler sekmesinden yönetilir' : 'Yalnızca Owner yönetebilir'}
                          </span>
                        ) : (
                          <fieldset disabled={loading || actionBusy} className="flex flex-wrap gap-1.5">
                            {status.kind === 'suspended' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'user-op',
                                    user,
                                    operation: 'restore',
                                  })
                                }
                                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-success-border)] bg-[var(--al-success-bg)] px-2.5 text-xs font-medium text-[var(--al-success)] hover:brightness-110"
                              >
                                Askıdan çıkar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'user-op',
                                    user,
                                    operation: 'suspend',
                                  })
                                }
                                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-danger-border)] bg-[var(--al-danger-bg)] px-2.5 text-xs font-medium text-[#fecaca] hover:brightness-110"
                              >
                                Askıya al
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  kind: 'user-op',
                                  user,
                                  operation: 'revoke-sessions',
                                })
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] px-2.5 text-xs font-medium text-[var(--al-text-primary)] hover:border-[var(--al-border-strong)] hover:bg-[var(--al-bg-surface-hover)]"
                            >
                              Oturumları kapat
                            </button>

                            {user.role === 'User' && eligible && (<button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  kind: 'user-op',
                                  user,
                                  operation: 'grant-moderator',
                                })
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] px-2.5 text-xs font-medium text-[var(--al-text-primary)] hover:border-[var(--al-border-strong)] hover:bg-[var(--al-bg-surface-hover)]"
                            >
                              Moderatör yap
                            </button>)}

                            {user.role === 'Moderator' && (<button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  kind: 'user-op',
                                  user,
                                  operation: 'remove-moderator',
                                })
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-canvas)] px-2.5 text-xs font-medium text-[var(--al-text-secondary)] hover:border-[var(--al-border-strong)] hover:text-[var(--al-text-primary)]"
                            >
                              Moderatörlüğü kaldır
                            </button>)}

                            {canGrantAdmin && eligible && knownAdminIds.size < adminLimit ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'grant-admin',
                                    user,
                                  })
                                }
                                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[var(--al-accent-border)]/45 bg-[var(--al-accent-soft)] px-2.5 text-xs font-medium text-[var(--al-accent-bright)] hover:bg-[var(--al-accent)]/30"
                              >
                                Admin yap
                              </button>
                            ) : null}
                          </fieldset>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-xs text-[var(--al-text-secondary)] tabular-nums">
          Sayfa {page}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={loading || page <= 1}
            onClick={() => {
              onPageChange(Math.max(1, page - 1));
            }}
          >
            Önceki sayfa
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={loading || !hasNextPage}
            onClick={() => {
              onPageChange(page + 1);
            }}
          >
            Sonraki sayfa
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction && activeDescriptor)}
        title={activeDescriptor?.title ?? ''}
        targetLabel={
          pendingAction ? `${pendingAction.user.displayName} (${pendingAction.user.email ?? pendingAction.user.id})` : ''
        }
        outcomeDescription={activeDescriptor?.outcome ?? ''}
        confirmLabel={activeDescriptor?.confirmLabel ?? 'Onayla'}
        destructive={activeDescriptor?.destructive ?? true}
        loading={actionBusy}
        onConfirm={() => void executePendingAction()}
        onClose={() => setPendingAction(null)}
      />
    </section>
  );
}
