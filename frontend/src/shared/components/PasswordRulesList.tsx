import { evaluatePasswordRules } from '../validation/passwordRules';

export interface PasswordRulesListProps {
  readonly id: string;
  readonly password: string;
  readonly showErrors?: boolean;
}

export function PasswordRulesList({ id, password, showErrors = false }: PasswordRulesListProps) {
  const rules = evaluatePasswordRules(password);
  const hasInput = password.length > 0;

  return (
    <ul
      id={id}
      aria-label="Parola kuralları"
      className="m-0 list-none space-y-1 rounded-md border border-[var(--al-border-subtle)] bg-[var(--al-bg-surface)] px-3 py-2.5 text-xs"
    >
      {rules.map((rule) => {
        const toneClass = rule.passed
          ? 'text-[var(--al-success)]'
          : showErrors
            ? 'text-[var(--al-danger)]'
            : hasInput
              ? 'text-[var(--al-text-secondary)]'
              : 'text-[var(--al-text-muted)]';

        return (
          <li key={rule.id} className={`flex items-center gap-2 ${toneClass}`}>
            <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
              {rule.passed ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path
                    d="M3 7.2L5.7 9.9L11 4.2"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <circle cx="7" cy="7" r="2.2" fill="currentColor" />
                </svg>
              )}
            </span>
            <span>
              <span className="sr-only-region">{rule.passed ? 'Sağlandı: ' : 'Eksik: '}</span>
              {rule.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
