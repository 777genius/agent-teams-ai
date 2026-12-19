import { useId } from 'react';

import { Button } from '@renderer/components/ui/button';
import { Label } from '@renderer/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';

import type { RuntimeProviderAccountChoiceDto } from '../../contracts';
import type { JSX } from 'react';

/**
 * Both namespaces remain separate, even when their provider and model names match. Main picks the
 * account (the sole usable one, else the one saved in Agent Teams), so the choice control appears
 * only for a real ambiguity Main cannot resolve. Account notices are always shown.
 */
export const RuntimeProviderAccountSelect = ({
  choices,
  value,
  disabled,
  required,
  onValueChange,
}: {
  readonly choices: readonly RuntimeProviderAccountChoiceDto[];
  readonly value?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly onValueChange: (token: string) => void;
}): JSX.Element | null => {
  const selectId = useId();
  const ambiguous =
    required === true &&
    !value &&
    choices.filter((choice) => !choice.unavailable).length > 1;
  if (!ambiguous && !choices.some((choice) => choice.notice)) return null;
  return (
    <div className="space-y-1.5" data-testid="runtime-provider-account-select">
      {ambiguous ? (
        <>
          <Label htmlFor={selectId}>OpenCode account</Label>
          <Select value={value ?? ''} disabled={disabled} onValueChange={onValueChange}>
            <SelectTrigger id={selectId} className="h-8 text-xs">
              <SelectValue placeholder="Choose an account source" />
            </SelectTrigger>
            <SelectContent>
              {choices.map((choice) => (
                <SelectItem
                  key={choice.connectionContextToken}
                  value={choice.connectionContextToken}
                  disabled={choice.unavailable}
                >
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      ) : null}
      {choices.map((choice) =>
        choice.notice ? (
          <p key={choice.connectionContextToken} role="status" className="text-xs text-text-muted">
            {choices.length > 1 ? `${choice.label}: ` : null}
            {choice.notice}
          </p>
        ) : null
      )}
      {ambiguous ? (
        <p className="text-xs text-text-muted">
          Choose which saved connection to use for this team.
        </p>
      ) : null}
    </div>
  );
};

export const RuntimeProviderAccountSelectionNotice = ({
  accounts,
  disabled,
}: {
  readonly accounts: {
    choices: readonly RuntimeProviderAccountChoiceDto[];
    connectionContextToken?: string;
    select: (token: string) => void;
    error: string | null;
    loading?: boolean;
    requiresSelection?: boolean;
    refresh: () => void;
  };
  readonly disabled?: boolean;
}): JSX.Element => {
  return (
    <div className="space-y-2">
      <RuntimeProviderAccountSelect
        choices={accounts.choices}
        value={accounts.connectionContextToken}
        onValueChange={accounts.select}
        disabled={disabled}
        required={accounts.requiresSelection}
      />
      {accounts.loading ? (
        <p role="status" className="text-xs text-text-muted">
          Checking OpenCode accounts...
        </p>
      ) : null}
      {accounts.error || accounts.choices.some((choice) => choice.unavailable) ? (
        <div role="alert" className="text-xs text-text-muted">
          {accounts.error ? <p>{accounts.error}</p> : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={accounts.refresh}
            disabled={disabled}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
};
