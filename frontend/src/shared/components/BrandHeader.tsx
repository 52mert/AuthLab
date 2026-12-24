import type { ReactNode } from 'react';

export interface BrandMarkProps {
  readonly badge?: string;
  readonly href?: string;
  readonly onNavigate?: (path: string) => void;
}

export function BrandMark({ badge, href = '/', onNavigate }: BrandMarkProps) {
  const content: ReactNode = (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1.5"
          y="1.5"
          width="25"
          height="25"
          rx="7"
          fill="#101829"
          stroke="#1f3552"
          strokeWidth="1.5"
        />
        <path
          d="M14 5.75L20.75 8.75V14.1C20.75 18.12 17.87 21.38 14 22.5C10.13 21.38 7.25 18.12 7.25 14.1V8.75L14 5.75Z"
          fill="#0f766e"
          fillOpacity="0.32"
          stroke="#2dd4bf"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="14" cy="13" r="2.1" fill="#2dd4bf" />
        <path
          d="M14 15.1V17.6"
          stroke="#2dd4bf"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
      <span className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--al-text-primary)]">
        AuthLab
      </span>
      {badge ? (
        <span className="rounded border border-[var(--al-border-default)] bg-[var(--al-bg-surface)] px-2 py-0.5 text-[11px] font-medium tracking-wide text-[var(--al-accent-bright)]">
          {badge}
        </span>
      ) : null}
    </span>
  );

  if (onNavigate) {
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          onNavigate(href);
        }}
        className="inline-flex min-h-[44px] items-center rounded-md no-underline"
        aria-label={badge ? `AuthLab ${badge}` : 'AuthLab ana sayfa'}
      >
        {content}
      </a>
    );
  }

  return <div className="inline-flex min-h-[44px] items-center">{content}</div>;
}
