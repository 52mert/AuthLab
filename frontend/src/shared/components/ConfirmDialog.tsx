import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly targetLabel: string;
  readonly outcomeDescription: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  readonly loading?: boolean;
  readonly extraContent?: ReactNode;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

/**
 * Yerel <dialog> öğesiyle erişilebilir onay penceresi (Modern Web Guidance):
 * - showModal() kullanılır; manuel role="dialog" veya aria-modal eklenmez.
 * - Yıkıcı işlemlerde ilk odak güvenli "Vazgeç" butonundadır.
 * - Esc ile kapanır ve kapatmada odak çağıran öğeye döner.
 */
export function ConfirmDialog({
  open,
  title,
  targetLabel,
  outcomeDescription,
  confirmLabel,
  cancelLabel = 'Vazgeç',
  destructive = true,
  loading = false,
  extraContent,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      cancelBtnRef.current?.focus();
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        e.preventDefault();
        if (!loading) {
          onClose();
        }
      }}
      className="al-dialog"
    >
      {open ? (
        <div className="space-y-4 p-5 sm:p-6">
          <h1
            id={titleId}
            className="m-0 text-base font-semibold tracking-[-0.01em] text-[var(--al-text-primary)]"
          >
            {title}
          </h1>

          <div id={descId} className="space-y-3 text-sm leading-relaxed text-[var(--al-text-secondary)]">
            <div className="rounded-md border border-[var(--al-border-subtle)] bg-[var(--al-bg-canvas)] px-3.5 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--al-text-muted)]">
                Hedef kullanıcı
              </div>
              <div className="mt-1 font-medium text-[var(--al-text-primary)] break-all">
                {targetLabel}
              </div>
            </div>

            <p className="m-0 text-[var(--al-text-secondary)]">{outcomeDescription}</p>
            {extraContent}
          </div>

          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={loading}
              onClick={onClose}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-md border border-[var(--al-border-default)] bg-[var(--al-bg-surface)] px-4 py-2.5 text-sm font-medium text-[var(--al-text-primary)] transition-colors hover:bg-[var(--al-bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {cancelLabel}
            </button>
            <Button
              type="button"
              variant={destructive ? 'danger' : 'primary'}
              loading={loading}
              loadingText="Uygulanıyor..."
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
