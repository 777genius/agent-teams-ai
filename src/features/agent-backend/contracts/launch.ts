/** User options only; captured executable/account/environment/native identity stay private. */
export interface BackendLaunchConfiguration {
  members: {
    memberId: string;
    model?: string;
    effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
    fastMode?: boolean;
    permissions?: 'manual' | 'bypass';
    context?: 'model-default' | 'one-million';
  }[];
}

export type BackendLaunchOption = 'model' | 'effort' | 'fastMode' | 'permissions' | 'context';

export interface BackendLaunchModelSelection {
  /** Desired application choices; private recipes remain with the original Team owner. */
  draft?: {
    providerId: 'anthropic' | 'codex' | 'opencode';
    target: { kind: 'lead' } | { kind: 'member'; name: string; originalName?: string };
    workspace?: string;
  };
  launchId: string;
  rosterRevision: string;
  /** Echoes the project the saved source read applied; absent for any other source. */
  projectPath?: string;
  memberId: string;
  model: string;
  effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
  context?: 'model-default' | 'one-million';
}

/** Original dialog routing references only; the Host owns all model observations. */
export interface BackendLaunchModelPreparation {
  preparationId: string;
  selections: BackendLaunchModelSelection[];
  projectContext?: import('./projectContext').BackendProjectReadinessLocator;
}

/** Selected Team/member model observation; no global authentication or launch grant. */
export interface BackendLaunchModelProbe extends BackendLaunchModelSelection {
  commandId: string;
  phase: 'running' | 'completed' | 'cancelled' | 'held';
  ok: boolean;
  expiresAt: number;
}

/**
 * Waiting observation of a running model check, never its outcome or evidence. `running: true`
 * means only "read again later"; any other answer requires the full `team.launch.probe.read`.
 */
export interface BackendLaunchModelProbeStatus {
  commandId: string;
  running: boolean;
}

/** Saved launch choices in the authorized Team context; not authentication/native observations. */
export interface BackendLaunchConfigurationView {
  launch: BackendLaunchSnapshot;
  members: {
    memberId: string;
    label: string;
    role: 'lead' | 'member';
    selected:
      | ({
          provider: 'claude' | 'codex' | 'opencode';
          workspace: string;
          /** Canonical saved member settings decide whether an edited Team workspace applies. */
          workspaceInherited?: boolean;
          model: string;
          /** Original OpenCode provider/model pair for presentation only; never a launch override. */
          qualifiedModel?: string;
          capabilities: BackendLaunchOption[];
        } & Omit<BackendLaunchConfiguration['members'][number], 'memberId' | 'model'>)
      | null;
  }[];
}

/** Model-only saved/captured source; no native allocation or launch-readiness statement. */
export interface BackendLaunchModelConfigurationView {
  /** `projectPath`: the requested project completed a saved definition that awaits one. */
  source: { sourceId: string; rosterRevision: string; projectPath?: string };
  members: BackendLaunchConfigurationView['members'];
}

/** Closed reason codes the Host reports per launch member; the renderer owns their wording. */
export const HOST_LAUNCH_MEMBER_REASONS = [
  'preparing',
  'preparation-unsettled',
  'preparation-unavailable',
  'opening',
  'runtime-unconfigured',
  'observation-unavailable',
  'no-allocation',
  'stopped',
  'explicit-stop',
  'binding-mismatch',
  'retained-interaction-unavailable',
  'custody-unresolved',
  'interaction-expired',
  'human-decision',
  'context-applied',
  'bootstrap-timeout',
  'runtime-lost',
  'dependency-unavailable',
  'context-unconfirmed',
  'launch-policy',
  'not-started',
] as const;

/** Application launch identities and progress; native/configuration identities stay private. */
export interface BackendLaunchSnapshot {
  launchId: string;
  rosterRevision: string;
  /** Older captures may lack times; ordinary progress refuses to invent them. */
  startedAtMs?: number | null;
  observedAtMs?: number;
  status: 'ready' | 'pending' | 'partial' | 'failed';
  ready: number;
  expected: number;
  retryCapability: 'same-binding-no-allocation-only';
  /** Admitted original user intent; effective options/native identities are not returned here. */
  admission?: { commandId: string; sourceRosterRevision: string };
  members: {
    memberId: string;
    generation: string | null;
    attemptId: string;
    status:
      | 'not-started'
      | 'pending-bootstrap'
      | 'pending-human'
      | 'ready'
      | 'failed'
      | 'unknown'
      | 'skipped';
    nativeReady: boolean;
    usable: boolean;
    controlAvailable: boolean;
    noAllocation: boolean;
    reason: string;
  }[];
}

/** The member's original session is attached and still controllable in this launch. */
export function isLaunchMemberLive(launch: BackendLaunchSnapshot, memberId: string): boolean {
  const member = launch.members.find((row) => row.memberId === memberId);
  return !!member && (member.controlAvailable || member.status === 'pending-human');
}
