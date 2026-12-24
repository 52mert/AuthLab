import type { ReactNode } from 'react';

export type AlertTone = 'error' | 'success' | 'warning' | 'info';

export interface AlertBannerProps {
  readonly tone: AlertTone;
  readonly title?: string;
  readonly children: ReactNode;
  readonly className?: string;
}

const TONE_STYLES: Record<AlertTone, { container: string; iconColor: string; label: string }> = {
  error: {
    container:
      'border-[var(--al-danger-border)] bg-[var(--al-danger-bg)] text-[#fecaca]',
    iconColor: 'text-[var(--al-danger)]',
    label: 'Hata',
  },
  success: {
    container:
      'border-[var(--al-success-border)] bg-[var(--al-success-bg)] text-[#d1fae5]',
    iconColor: 'text-[var(--al-success)]',
    label: 'Başarılı',
  },
  warning: {
    container:
      'border-[var(--al-warning-border)] bg-[var(--al-warning-bg)] text-[#fef3c7]',
    iconColor: 'text-[var(--al-warning)]',
    label: 'Uyarı',
  },
  info: {
    container:
      'border-[var(--al-info-border)] bg-[var(--al-info-bg)] text-[#e0f2fe]',
    iconColor: 'text-[var(--al-info)]',
    label: 'Bilgi',
  },
};

export function AlertBanner({ tone, title, children, className = '' }: AlertBannerProps) {
  const style = TONE_STYLES[tone];
  const isUrgent = tone === 'error' || tone === 'warning';

  return (
    <div
      role={isUrgent ? 'alert' : 'status'}
      aria-live={isUrgent ? 'assertive' : 'polite'}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-relaxed break-words ${style.container} ${className}`}
    >
      <span className={`mt-0.5 shrink-0 ${style.iconColor}`} aria-hidden="true">
        {tone === 'success' ? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M5 8.2L7 10.2L11.2 6"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : tone === 'info' ? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 7.2V11.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="8" cy="5" r="0.85" fill="currentColor" />
          </svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.8V8.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="8" cy="11.1" r="0.85" fill="currentColor" />
          </svg>
        )}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <span className="sr-only-region">{style.label}: </span>
        {title ? <p className="m-0 font-semibold">{title}</p> : null}
        <div className="m-0">{children}</div>
      </div>
    </div>
  );
}
