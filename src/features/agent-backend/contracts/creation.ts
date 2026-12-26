/** Only an original owner-confirmed refusal may release a Create form's retained intent. */
export type TeamCreationRefusalCode = 'invalid' | 'conflict' | 'forbidden' | 'unavailable';
export interface TeamCreationFailure {
  kind: 'captured-team-create-refusal';
  code: TeamCreationRefusalCode;
  outcome: 'not-dispatched' | 'rejected';
}

export class TeamCreationRefusal extends Error {
  readonly code: TeamCreationRefusalCode;
  readonly outcome: TeamCreationFailure['outcome'];

  constructor(code: TeamCreationRefusalCode, outcome: TeamCreationFailure['outcome']) {
    super(`Captured Host creation refused (${code}). Correct the form and try again.`);
    this.name = 'TeamCreationRefusal';
    this.code = code;
    this.outcome = outcome;
  }
}

export function parseTeamCreationFailure(value: unknown): TeamCreationFailure | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).some((key) => !['kind', 'code', 'outcome'].includes(key)) ||
    row.kind !== 'captured-team-create-refusal' ||
    !['invalid', 'conflict', 'forbidden', 'unavailable'].includes(String(row.code)) ||
    !['not-dispatched', 'rejected'].includes(String(row.outcome))
  )
    return undefined;
  return {
    kind: 'captured-team-create-refusal',
    code: row.code as TeamCreationRefusalCode,
    outcome: row.outcome as TeamCreationFailure['outcome'],
  };
}

/** The Host refused the project folder; the form explains it instead of reporting a hold. */
export class TeamCreationWorkspaceRefused extends Error {
  /** `realPath` is set when the entered path is a symlink to that directory. */
  constructor(missing: boolean, realPath?: string) {
    super(
      missing
        ? 'Project folder does not exist. Create it first.'
        : realPath
          ? 'Project folder must be given by its real path: ' + realPath
          : 'Project folder must be a directory given by its real path (no symlinked path).'
    );
    this.name = 'TeamCreationWorkspaceRefused';
  }
}
