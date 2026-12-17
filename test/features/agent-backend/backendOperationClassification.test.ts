// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createHostCrossTeamComposition } from '../../../packages/legacy-agent-host/src/composition/createHostCrossTeamComposition';
import { createHostGroupComposition } from '../../../packages/legacy-agent-host/src/composition/createHostGroupComposition';
import { createRuntimeHostMethods } from '../../../packages/legacy-agent-host/src/composition/createRuntimeHostMethods';
import { createTeamLaunchMethods } from '../../../packages/legacy-agent-host/src/composition/createTeamLaunchMethods';
import { createTeamLifecycleMethods } from '../../../packages/legacy-agent-host/src/composition/createTeamLifecycleMethods';
import { createTeamReviewMethods } from '../../../packages/legacy-agent-host/src/review/createTeamReviewMethods';
import {
  BACKEND_READ_OPERATIONS,
  BACKEND_TEAM_READ_PRESERVING_EFFECTS,
} from '../../../src/features/agent-backend/contracts/readOperations';

import type { HostMethod } from '../../../packages/legacy-agent-host/src/index';
import type { BackendOperation } from '../../../src/features/agent-backend/contracts/operations';
import type { BackendReadOperation } from '../../../src/features/agent-backend/contracts/readOperations';

/**
 * Reviewed effects on Desktop Main or the Host, kept apart from the production read list. Each
 * persists state, starts, settles or cancels work, holds a lease or authorizes something; an
 * operation that only might is listed here too. A new operation fails typechecking below until it
 * is added here or to `BACKEND_READ_OPERATIONS`.
 */
const EFFECT_OPERATIONS = [
  // Writes by name: Team, task, message, group, process, review, runtime and launch commands.
  'attachment.upload',
  'crossTeam.send',
  'goal.control',
  'group.archive',
  'group.create',
  'group.reaction.set',
  'group.send',
  'host.recovery.start',
  'message.send',
  'process.terminate',
  'review.invoke',
  'runtime.approval.settings.update',
  'runtime.checkpoint',
  'runtime.dispatch',
  'runtime.interaction',
  'runtime.interrupt',
  'runtime.open',
  'runtime.reconcile',
  'runtime.restore',
  'runtime.stop',
  'task.assign',
  'task.attachment.add',
  'task.attachment.remove',
  'task.board.clear',
  'task.board.order',
  'task.board.review-flow',
  'task.clarification',
  'task.comment',
  'task.create',
  'task.lifecycle',
  'task.relationship',
  'task.review',
  'task.start',
  'task.update',
  'team.launch.capture',
  'team.launch.retry',
  'team.launch.start',
  'team.lifecycle.change',
  'team.lifecycle.purge',
  'team.member.action.execute',
  'team.member.action.prepare',
  'team.project-context.prepare',
  'team.queue.discard',
  'team.roster.replace',
  // Never audited as reads, so they stay effects.
  'runtime.checkpoints.read',
  'tasks.inventory',
  'team.launch.restorations.read',
  'team.launch.resume.prepare',
  // Named like reads, but they change state (Host paths under packages/legacy-agent-host/src).
  // Issues a recovery capability and captures the Host client (main BackendOwnerRouter.recover).
  'host.recovery.capture',
  // Observing an absent process completes a requested terminate (process/TeamProcessCommands.ts).
  'process.lookup',
  // Replays an interrupted review decision WAL and completes its receipt (HostTeamReview.ts).
  'review.recovery.read',
  // Tracked as an opening like launch start and prepares saved model sources (savedTeamModelProbe.ts).
  'team.launch.model.configuration.read',
  // Cancels a model probe; Main also confirms stopped gateway runs (HostGatewayRuntime.ts).
  'team.launch.probe.cancel',
  // Prepares the provider profile target; Main confirms stopped gateway runs as for cancel.
  'team.launch.probe.read',
  // Work lane: starts a model probe after Main admits its budget (createDesktopBackendFacade.ts).
  'team.launch.probe.start',
  // Captures the probe locator as a tracked opening, like cancel (teamLaunchModelProbeStatus.ts).
  'team.launch.probe.status',
  // Finishes a pending permanent deletion and retires the Team (createTeamBackupComposition.ts).
  'team.lifecycle.purge.lookup',
  // With Main's live roster input it settles or rejects a pending roster change (TeamHost.ts).
  'team.roster.lookup',
  // Main replays a roster replace it retained as uncertain before reading (CapturedRosterCommands).
  'team.roster.read',
] as const satisfies readonly BackendOperation[];

type Unclassified = Exclude<
  BackendOperation,
  BackendReadOperation | (typeof EFFECT_OPERATIONS)[number]
>;
// Typechecking fails here, naming the operation, until every operation has a read/effect decision.
const everyOperationClassified: [Unclassified] extends [never] ? true : Unclassified = true;

const reads = [...BACKEND_READ_OPERATIONS];
const effects: readonly BackendOperation[] = EFFECT_OPERATIONS;

/**
 * Host method records as composed by the Host; handlers are never called here. Two sources stay
 * outside this lane check and rely on the reviewed list above: TeamHost builds its `team.*` product
 * methods inline around a live writer lease, and `team.execute` carries many operations in its
 * payload; the process factory serves every method, including terminate, on the control lane.
 */
function hostMethods(): Record<string, HostMethod> {
  const inert = {} as never;
  const ports = {
    profile: { owner: { storageRoot: 'TEST-unused-root' } as never, principalId: 'TEST-principal' },
    teams: new Map(),
    assertCurrent: () => undefined,
  };
  return {
    ...createHostGroupComposition({ ...ports, getRun: inert, kick: inert }).methods,
    ...createHostCrossTeamComposition({ ...ports, activeInputs: inert }).methods,
    ...createTeamLaunchMethods({
      profile: { owner: inert, principalId: 'TEST-principal' },
      teams: new Map(),
      runtime: inert,
      management: inert,
      contexts: inert,
      assertCurrent: () => undefined,
    }),
    ...createRuntimeHostMethods({
      runtime: { execute: inert, executeMemberAction: inert },
      parse: inert,
    }),
    ...createTeamLifecycleMethods(inert).methods,
    ...createTeamReviewMethods({ select: inert }),
  };
}

/** Main sends an operation either as the Host method of the same name or prefixed with `team.`. */
function operationOf(method: string): BackendOperation | undefined {
  return [method, method.replace(/^team\./, '')].find(
    (name): name is BackendOperation =>
      BACKEND_READ_OPERATIONS.has(name as BackendOperation) ||
      effects.includes(name as BackendOperation)
  );
}

describe('backend operation classification', () => {
  it('classifies every operation exactly once', () => {
    expect(everyOperationClassified).toBe(true);
    expect(new Set(effects).size).toBe(effects.length);
    expect(reads.filter((operation) => effects.includes(operation))).toEqual([]);
  });

  it('never lists a Host work-lane method as a read', () => {
    const methods = Object.entries(hostMethods());
    expect(methods.filter(([, method]) => !['work', 'control'].includes(method.lane))).toEqual([]);
    const work = methods.filter(([, method]) => method.lane === 'work').map(([name]) => name);
    expect(work.length).toBeGreaterThan(0);
    // Every work method must still map to an operation, or this check would silently pass.
    expect(work.filter((method) => operationOf(method) === undefined)).toEqual([]);
    expect(work.filter((method) => BACKEND_READ_OPERATIONS.has(operationOf(method)!))).toEqual([]);
  });

  it('keeps Team read ordering only for listed effects', () => {
    const preserving = [...BACKEND_TEAM_READ_PRESERVING_EFFECTS];
    expect(preserving.filter((operation) => !effects.includes(operation))).toEqual([]);
  });
});
