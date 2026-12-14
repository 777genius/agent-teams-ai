/**
 * When each Host Team's change feed was last read successfully in the current context. Only a
 * successful read counts; any failure, context change or stop forgets the Team immediately.
 */
export class HostTeamFeedHealth {
  private readonly observedAt = new Map<string, number>();

  observe(teamName: string, at = Date.now()): void {
    this.observedAt.set(teamName, at);
  }

  forget(teamName?: string): void {
    if (teamName === undefined) this.observedAt.clear();
    else this.observedAt.delete(teamName);
  }

  /** True only when this Team's feed was read successfully less than `maxAgeMs` ago. */
  isCurrent(teamName: string, maxAgeMs: number, now = Date.now()): boolean {
    const at = this.observedAt.get(teamName);
    return at !== undefined && now - at < maxAgeMs;
  }
}

/** The renderer has one Host change loop; its health is shared with the store's fallback poll. */
export const hostTeamFeedHealth = new HostTeamFeedHealth();
