import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly loading?: boolean;
  readonly loadingText?: string;
  readonly fullWidth?: boolean;
  readonly children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--al-accent)] text-white border border-[var(--al-accent-border)]/45 hover:bg-[var(--al-accent-hover)] active:bg-[var(--al-accent-active)] disabled:opacity-55',
  secondary:
    'bg-[var(--al-bg-surface)] text-[var(--al-text-primary)] border border-[var(--al-border-default)] hover:bg-[var(--al-bg-surface-hover)] hover:border-[var(--al-border-strong)] disabled:opacity-55',
  danger:
    'bg-[var(--al-danger-solid)] text-white border border-[#f87171]/40 hover:bg-[var(--al-danger-solid-hover)] disabled:opacity-55',
  ghost:
    'bg-transparent text-[var(--al-text-secondary)] border border-transparent hover:bg-[var(--al-bg-surface)] hover:text-[var(--al-text-primary)] disabled:opacity-55',
};

export function Button({
  variant = 'primary',
  loading = false,
  loadingText,
  fullWidth = false,
  disabled,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed ${
        fullWidth ? 'w-full' : ''
      } ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : null}
      <span>{loading && loadingText ? loadingText : children}</span>
    </button>
  );
}
