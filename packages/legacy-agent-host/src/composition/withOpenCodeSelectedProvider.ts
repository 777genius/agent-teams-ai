import { TeamLaunchError } from '../team-launch/contracts.js';

const invalid = (): never => {
  throw new TeamLaunchError('invalid', 'launch-provider-policy');
};

function providerList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((provider) => typeof provider !== 'string')) invalid();
  return value as string[];
}

/** Extend the captured V1 discovery list for this exact selection, before deriving its proof. */
export function withOpenCodeSelectedProvider(
  environment: Readonly<Record<string, string>>,
  providerId: string
): Record<string, string> {
  const content = environment.OPENCODE_CONFIG_CONTENT;
  if (content === undefined) return { ...environment };
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    invalid();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const config = value as Record<string, unknown>;
  const enabled = providerList(config.enabled_providers);
  const disabled = providerList(config.disabled_providers);
  // Explicit native policy still wins over an application model selection.
  if (disabled?.includes(providerId))
    throw new TeamLaunchError('invalid', 'launch-provider-disabled');
  if (!enabled || enabled.includes(providerId)) return { ...environment };
  return {
    ...environment,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      ...config,
      enabled_providers: [...enabled, providerId],
    }),
  };
}
