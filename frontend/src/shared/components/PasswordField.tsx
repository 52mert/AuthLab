import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { PasswordRulesList } from './PasswordRulesList';

export interface PasswordFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur?: () => void;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly placeholder?: string;
  readonly enterKeyHint?: InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly maxLength?: number;
  readonly error?: string | undefined;
  readonly labelRight?: ReactNode;
  readonly showRules?: boolean;
  readonly showRuleErrors?: boolean;
}

export function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  autoComplete,
  placeholder = '••••••••••••',
  enterKeyHint = 'done',
  required = true,
  disabled = false,
  maxLength = 128,
  error,
  labelRight,
  showRules = false,
  showRuleErrors = false,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  const rulesId = showRules ? `${id}-rules` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [rulesId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-[var(--al-text-primary)]"
        >
          {label}
        </label>
        {labelRight ? <div className="shrink-0">{labelRight}</div> : null}
      </div>

      {showRules ? (
        <PasswordRulesList
          id={rulesId!}
          password={value}
          showErrors={showRuleErrors}
        />
      ) : null}

      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          autoComplete={autoComplete}
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={describedBy}
          className={`min-h-[44px] w-full rounded-md border bg-[var(--al-bg-input)] py-2.5 pr-12 pl-3.5 text-sm text-[var(--al-text-primary)] placeholder:text-[var(--al-text-muted)] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
            error
              ? 'border-[var(--al-danger)] focus-visible:border-[var(--al-danger)]'
              : 'border-[var(--al-border-default)] hover:border-[var(--al-border-strong)] focus-visible:border-[var(--al-accent-border)]'
          }`}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          disabled={disabled}
          aria-label={visible ? 'Parolayı gizle' : 'Parolayı göster'}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex min-w-[44px] cursor-pointer items-center justify-center rounded-r-md text-[var(--al-text-secondary)] hover:text-[var(--al-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {visible ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M3 3L21 21M10.58 10.58A2 2 0 0 0 13.42 13.42M9.88 5.09A10.94 10.94 0 0 1 12 4.9C17 4.9 20.27 8.11 21.5 12C21.02 13.52 20.17 14.87 19.04 15.96M6.61 6.61C4.62 7.96 3.22 9.84 2.5 12C3.73 15.89 7 19.1 12 19.1C13.62 19.1 15.11 18.76 16.42 18.17"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M2.5 12C3.73 8.11 7 4.9 12 4.9C17 4.9 20.27 8.11 21.5 12C20.27 15.89 17 19.1 12 19.1C7 19.1 3.73 15.89 2.5 12Z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
            </svg>
          )}
        </button>
      </div>

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="m-0 flex items-start gap-1.5 text-xs text-[var(--al-danger)] break-words"
        >
          <span aria-hidden="true" className="mt-0.5 shrink-0 font-semibold">
            !
          </span>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
