import { useId, useMemo, useState } from 'react';
import { AlertBanner } from '../../shared/components/AlertBanner';
import { Button } from '../../shared/components/Button';
import type { AdminAuditEvent } from '../api/types';

export interface AuditSectionProps {
  readonly events: readonly AdminAuditEvent[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRefresh: () => Promise<void> | void;
}

const ACTION_LABELS: Readonly<Record<string, string>> = {
  suspend: 'Askıya alındı',
  restore: 'Askıdan çıkarıldı',
  'revoke-sessions': 'Oturumlar kapatıldı',
  'grant-moderator': 'Moderatör verildi',
  'remove-moderator': 'Moderatör kaldırıldı',
  'grant-admin': 'Ek Admin verildi',
  'remove-admin': 'Ek Admin kaldırıldı',
  'db-add-owner': 'SQL · Owner eklendi',
  'db-remove-owner': 'SQL · Owner kaldırıldı',
  'db-add-admin': 'SQL · Admin eklendi',
  'db-remove-admin': 'SQL · Admin kaldırıldı',
  'db-add-moderator': 'SQL · Moderatör eklendi',
  'db-remove-moderator': 'SQL · Moderatör kaldırıldı',
  'db-add-other': 'SQL · Diğer rol eklendi',
  'db-remove-other': 'SQL · Diğer rol kaldırıldı',
  'bootstrap-owner': 'İlk Owner atandı',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('tr-TR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AuditSection({ events, loading, error, onRefresh }: AuditSectionProps) {
  const captionId = useId();
  const [query, setQuery] = useState('');

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return events;
    return events.filter((ev) => {
      const label = (ACTION_LABELS[ev.action] ?? ev.action).toLowerCase();
      return (
        String(ev.id).includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        label.includes(q) ||
        ev.actorName?.toLowerCase().includes(q) ||
        ev.targetName?.toLowerCase().includes(q) ||
        ev.actorId.toLowerCase().includes(q) ||
        ev.targetId.toLowerCase().includes(q)
      );
    });
  }, [events, query]);

  return (
    <section aria-labelledby={captionId} className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id={captionId} className="m-0 text-base font-semibold text-[var(--al-text-primary)]">
            Yönetim kayıtları
          </h2>
          <p className="m-0 mt-0.5 text-xs text-[var(--al-text-secondary)]">
            Son {events.length} yönetim ve SQL rol kaydı (en fazla 100 kayıt)
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="w-full sm:w-64">
            <label htmlFor="audit-local-search" className="sr-only-region">
              Bu listede ara
            </label>
            <input
              id="audit-local-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Bu listede ara"
              enterKeyHint="search"
              className="min-h-[44px] w-full rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-input)] px-3.5 text-sm text-[var(--al-text-primary)] placeholder:text-[var(--al-text-muted)] hover:border-[var(--al-border-strong)]"
            />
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
      </div>

      {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="al-table-region"
      >
        <table className="al-table">
          <thead>
            <tr>
              <th scope="col">Kayıt #</th>
              <th scope="col">İşlem</th>
              <th scope="col">İşlemi yapan</th>
              <th scope="col">Hedef</th>
              <th scope="col">Tarih</th>
            </tr>
          </thead>
          <tbody>
            {loading && events.length === 0 ? (
              <tr>
                <td colSpan={5} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  Yönetim kayıtları yükleniyor...
                </td>
              </tr>
            ) : filteredEvents.length === 0 ? (
              <tr>
                <td colSpan={5} data-label="" className="py-8 text-center text-[var(--al-text-secondary)]">
                  {query.trim()
                    ? `Yüklü ${events.length} kayıtta eşleşen sonuç bulunamadı.`
                    : 'Henüz yönetim kaydı bulunmuyor.'}
                </td>
              </tr>
            ) : (
              filteredEvents.map((ev) => (
                <tr key={ev.id}>
                  <th scope="row" data-label="Kayıt #">
                    <span className="font-mono-code text-xs text-[var(--al-text-secondary)]">
                      #{ev.id}
                    </span>
                  </th>
                  <td data-label="İşlem">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--al-text-primary)]">
                        {ACTION_LABELS[ev.action] ?? ev.action}
                      </span>
                      <code className="rounded border border-[var(--al-border-subtle)] bg-[var(--al-bg-canvas)] px-1.5 py-0.5 font-mono-code text-[11px] text-[var(--al-text-muted)]">
                        {ev.action}
                      </code>
                    </div>
                  </td>
                  <td data-label="İşlemi yapan">
                    <div className="font-medium break-all">{ev.actorName ?? (ev.actorId === 'db-trigger' ? 'Veritabanı tetikleyicisi' : ev.actorId === 'local-dev-bootstrap' ? 'Yerel kurulum' : 'Bilinmeyen hesap')}</div>
                    <code className="font-mono-code text-xs text-[var(--al-text-secondary)] break-all">
                      {ev.actorId}
                    </code>
                  </td>
                  <td data-label="Hedef">
                    <div className="font-medium break-all">{ev.targetName ?? (ev.targetId === 'local-dev-bootstrap' ? 'Yerel kurulum' : 'Bilinmeyen hesap')}</div>
                    <code className="font-mono-code text-xs text-[var(--al-text-secondary)] break-all">
                      {ev.targetId}
                    </code>
                  </td>
                  <td data-label="Tarih">
                    <time
                      dateTime={ev.createdUtc}
                      title={ev.createdUtc}
                      className="text-xs text-[var(--al-text-secondary)] tabular-nums"
                    >
                      {formatDate(ev.createdUtc)}
                    </time>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
