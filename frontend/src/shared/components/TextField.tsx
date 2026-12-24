import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';

export interface TextFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur?: () => void;
  readonly type?: InputHTMLAttributes<HTMLInputElement>['type'];
  readonly placeholder?: string;
  readonly autoComplete?: string;
  readonly spellCheck?: boolean;
  readonly enterKeyHint?: InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
  readonly inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode'];
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly maxLength?: number;
  readonly minLength?: number;
  readonly hint?: string;
  readonly error?: string | undefined;
  readonly labelRight?: ReactNode;
  readonly multiline?: boolean;
  readonly rows?: number;
  readonly monospace?: boolean;
  readonly ariaLabel?: string;
}

export function TextField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  type = 'text',
  placeholder,
  autoComplete,
  spellCheck,
  enterKeyHint,
  inputMode,
  required = false,
  disabled = false,
  maxLength,
  minLength,
  hint,
  error,
  labelRight,
  multiline = false,
  rows = 3,
  monospace = false,
  ariaLabel,
}: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  const baseControlClasses = `w-full rounded-md border bg-[var(--al-bg-input)] px-3.5 text-sm text-[var(--al-text-primary)] placeholder:text-[var(--al-text-muted)] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${
    error
      ? 'border-[var(--al-danger)] focus-visible:border-[var(--al-danger)]'
      : 'border-[var(--al-border-default)] hover:border-[var(--al-border-strong)] focus-visible:border-[var(--al-accent-border)]'
  } ${monospace ? 'font-mono-code text-[13px]' : ''}`;

  const textareaProps: TextareaHTMLAttributes<HTMLTextAreaElement> = {
    id,
    name,
    value,
    rows,
    required,
    disabled,
    placeholder,
    autoComplete,
    spellCheck,
    maxLength,
    minLength,
    'aria-invalid': error ? 'true' : 'false',
    'aria-describedby': describedBy,
    'aria-label': ariaLabel,
    onBlur,
    onChange: (e) => onChange(e.target.value),
    className: `${baseControlClasses} min-h-[88px] resize-y py-2.5 leading-relaxed`,
  };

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

      {hint ? (
        <p id={hintId} className="m-0 text-xs text-[var(--al-text-secondary)]">
          {hint}
        </p>
      ) : null}

      {multiline ? (
        <textarea {...textareaProps} />
      ) : (
        <input
          id={id}
          name={name}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          autoComplete={autoComplete}
          spellCheck={spellCheck}
          enterKeyHint={enterKeyHint}
          inputMode={inputMode}
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          minLength={minLength}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={describedBy}
          aria-label={ariaLabel}
          className={`${baseControlClasses} min-h-[44px] py-2.5`}
        />
      )}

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
