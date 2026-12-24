import { useId, useState } from 'react';
import { isApiError } from '../../shared/api/httpClient';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { adminApi } from '../api/adminApi';
import type { AdminAccount } from '../api/types';



export interface AdminsSectionProps {
  readonly adminLimit: number;
  readonly canEdit: boolean;
  readonly onFindUser: () => void;
  readonly admins: readonly AdminAccount[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRefresh: () => Promise<void> | void;
  readonly onMutationSuccess: (message: string) => Promise<void> | void;
}

export function AdminsSection({
  admins, adminLimit, canEdit, onFindUser,
  loading,
  error,
  onRefresh,
  onMutationSuccess,
}: AdminsSectionProps) {
  const captionId = useId();
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<AdminAccount | null>(null);
  const [busy, setBusy] = useState(false);

  const atLimit = admins.length >= adminLimit;

  async function confirmDialogAction() {
    if (!dialog || busy || !canEdit || loading) return;
    setBusy(true);
    setActionError(null);

    try {
      await adminApi.removeAdmin(dialog.id);
      setDialog(null);
      await onMutationSuccess(`${dialog.displayName} için Admin yetkisi kaldırıldı. Hesap korundu.`);
    } catch (err) {
      setDialog(null);
      setActionError(
        isApiError(err) ? err.message : 'Admin yetki işlemi sırasında beklenmeyen bir hata oluştu.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={captionId} className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id={captionId} className="m-0 text-base font-semibold text-[var(--al-text-primary)]">
            Ek Adminler
          </h2>
          <p className="m-0 mt-0.5 text-xs text-[var(--al-text-secondary)] tabular-nums">
            Yalnızca Owner yönetebilir · Mevcut ek admin: {admins.length} / {adminLimit} (Owner
            hariç)
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          loading={loading}
          loadingText="Yenileniyor..."
          onClick={() => void onRefresh()}
        >
          Yenile
        </Button>
      </div>

      {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}
      {actionError ? <AlertBanner tone="error">{actionError}</AlertBanner> : null}

      {atLimit ? (
        <AlertBanner tone="warning" title={`Ek admin sınırı dolu (${admins.length} / ${adminLimit})`}>
          Owner hariç en fazla {adminLimit} ek admin tanımlanabilir. Yeni bir ek admin atamak için önce mevcut
          bir ek adminin yetkisini kaldırmalısın.
        </AlertBanner>
      ) : null}

      <Button type="button" disabled={atLimit || !canEdit || loading} onClick={onFindUser}>
        Admin atamak için kullanıcı bul
      </Button>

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
              <th scope="col">E-posta</th>
              <th scope="col">Kimlik (ID)</th>
              <th scope="col">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {loading && admins.length === 0 ? (
              <tr>
                <td colSpan={4} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  Ek adminler yükleniyor...
                </td>
              </tr>
            ) : admins.length === 0 ? (
              <tr>
                <td colSpan={4} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  Henüz ek admin atanmamış.
                </td>
              </tr>
            ) : (
              admins.map((admin) => (
                <tr key={admin.id}>
                  <th scope="row" data-label="Görünen ad">
                    <span className="font-medium text-[var(--al-text-primary)] break-words">
                      {admin.displayName}
                    </span>
                  </th>
                  <td data-label="E-posta">
                    <span className="text-[var(--al-text-primary)] break-all">{admin.email}</span>
                  </td>
                  <td data-label="Kimlik (ID)">
                    <code className="font-mono-code text-xs text-[var(--al-text-secondary)] break-all">
                      {admin.id}
                    </code>
                  </td>
                  <td data-label="İşlem">
                    <Button
                      type="button"
                      variant="danger" disabled={!canEdit || loading || busy}
                      onClick={() => setDialog(admin)}
                    >
                      Admin yetkisini kaldır
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={dialog !== null}
        title="Admin yetkisi kaldırılsın mı?"
        targetLabel={dialog ? `${dialog.displayName} (${dialog.email} · ${dialog.id})` : ''}
        outcomeDescription="Hesap korunur. Yönetim yetkileri kaldırılır, tüm oturumlar kapatılır ve işlem kaydedilir."
        confirmLabel="Yetkiyi kaldır"
        destructive
        loading={busy}
        onConfirm={() => void confirmDialogAction()}
        onClose={() => setDialog(null)}
      />
    </section>
  );
}
