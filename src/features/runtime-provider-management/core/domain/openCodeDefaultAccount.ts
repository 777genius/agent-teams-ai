/**
 * The one rule for the OpenCode account used when nothing was chosen explicitly: among the usable
 * accounts (connected ones first), the single account saved in Agent Teams, else the sole account.
 * Undefined is a real ambiguity that callers must not resolve by guessing.
 */
export function selectDefaultOpenCodeAccount<T>(
  accounts: readonly T[],
  account: (value: T) => { connected: boolean; savedInAgentTeams: boolean }
): T | undefined {
  const connected = accounts.filter((value) => account(value).connected);
  const candidates = connected.length ? connected : accounts;
  const saved = candidates.filter((value) => account(value).savedInAgentTeams);
  if (saved.length === 1) return saved[0];
  return candidates.length === 1 ? candidates[0] : undefined;
}
