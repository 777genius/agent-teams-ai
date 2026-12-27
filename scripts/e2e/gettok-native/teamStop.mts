import assert from 'node:assert/strict';

import { OPEN_CODE_STOP_FAILURE_CODES } from '../../../src/shared/utils/openCodeStopFailureCodes.ts';
import { projectIpcCausalFailure } from '../opencode-diagnostics/ipc-causal-failure.mts';
import { serializedFunction } from '../release-updater/serialized-function.mts';

import type { DesktopFixture } from './support.mts';

/** Self-contained so the same finite projection runs before and after CDP. */
export function nativeStopFailure(
  value: unknown,
  projectCause: typeof projectIpcCausalFailure,
  knownCodes: readonly string[]
) {
  const own = (object: unknown, key: string): unknown => {
    try {
      if (!object || typeof object !== 'object') return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
    } catch {
      return undefined;
    }
  };
  let outcome: unknown;
  let codes: unknown;
  let cause: unknown;
  if (typeof value === 'string' && value.length <= 4096) {
    const firstLine = value.split('\n', 1)[0];
    const match =
      /^team_stop_unconfirmed:(stopped|stop_failed|timed_out|runtime_already_down|unknown)(?::([a-z_,]+))?$/.exec(
        firstLine
      );
    if (match) {
      outcome = match[1];
      codes = match[2]?.split(',');
      cause = value;
    }
  } else if (value && typeof value === 'object') {
    outcome = own(value, 'outcome');
    codes = own(value, 'diagnosticCodes');
    cause = own(value, 'causalFailure');
  }
  const diagnosticCodes: string[] = [];
  if (Array.isArray(codes)) {
    const length = own(codes, 'length');
    if (typeof length === 'number' && length <= 128) {
      for (let index = 0; index < length; index++) {
        const code = own(codes, String(index));
        if (
          typeof code === 'string' &&
          knownCodes.includes(code) &&
          !diagnosticCodes.includes(code)
        )
          diagnosticCodes.push(code);
      }
    }
  }
  let causalFailure: ReturnType<typeof projectIpcCausalFailure> = null;
  try {
    causalFailure = projectCause(cause);
  } catch {
    // A malformed diagnostic never replaces the rejected Stop with success.
  }
  return {
    outcome:
      ['stopped', 'stop_failed', 'timed_out', 'runtime_already_down', 'unknown'].find(
        (known) => known === outcome
      ) ?? 'unknown',
    diagnosticCodes,
    causalFailure,
  };
}

/** Record the existing Stop acknowledgement without retrying or weakening it. */
export async function stopTeamWithEvidence(
  desktop: Pick<DesktopFixture, 'page' | 'evidence'>,
  team: string,
  evidenceName: string
): Promise<void> {
  const observe = async (
    teamName: string,
    projectFailure: typeof nativeStopFailure,
    projectCause: typeof projectIpcCausalFailure,
    codes: readonly string[]
  ) => {
    try {
      const modulePath = '/api/index.ts';
      const { api } = (await import(modulePath)) as {
        api: { teams: { stop(name: string): Promise<void> } };
      };
      await api.teams.stop(teamName);
      return { acknowledged: true };
    } catch (error) {
      // Read only an own data property: getters and arbitrary thrown values stay private.
      let message: unknown;
      try {
        const descriptor = Object.getOwnPropertyDescriptor(error, 'message');
        if (descriptor && Object.hasOwn(descriptor, 'value')) message = descriptor.value;
      } catch {
        // Non-object rejections have no diagnostic message to retain.
      }
      return { acknowledged: false, ...projectFailure(message, projectCause, codes) };
    }
  };
  const expression = `${serializedFunction(observe)}(${JSON.stringify(team)}, ${serializedFunction(nativeStopFailure)}, ${serializedFunction(projectIpcCausalFailure)}, ${JSON.stringify(OPEN_CODE_STOP_FAILURE_CODES)})`;
  let result: { acknowledged: boolean } | undefined;
  let failureClass = 'renderer_stop_rejected';
  try {
    result = await desktop.page.evaluate<{ acknowledged: boolean }>(expression);
  } catch {
    failureClass = 'evaluation_failed';
  }
  const diagnostic =
    result?.acknowledged === true
      ? { acknowledged: true }
      : {
          acknowledged: false,
          failureClass,
          ...nativeStopFailure(result, projectIpcCausalFailure, OPEN_CODE_STOP_FAILURE_CODES),
        };
  await desktop.evidence(evidenceName, diagnostic);
  assert.equal(diagnostic.acknowledged, true, 'Native team Stop was not acknowledged');
}
