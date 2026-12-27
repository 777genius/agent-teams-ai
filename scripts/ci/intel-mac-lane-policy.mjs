// Single owner of the Intel macOS (darwin-x64) CI lane policy.
// Decision and coverage: docs/ci-qualification.md#intel-macos-lanes.
// Dependency-free so the reusable policy job runs on the runner's own Node
// without installing the workspace.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const INTEL_MAC_RUNNER = 'macos-15-intel';
export const INTEL_MAC_LABEL = 'ci:intel';
// Every Intel-bearing workflow repeats this exact nightly trigger.
export const INTEL_MAC_NIGHTLY_CRON = '23 2 * * *';

/**
 * Intel lanes are optional only for an ordinary pull_request event without the
 * opt-in label. Every other event (schedule, workflow_dispatch, push, release)
 * and any malformed PR payload requires them.
 */
export function decideIntelMacLanes(eventName, event) {
  if (eventName !== 'pull_request')
    return { required: true, reason: `${eventName || 'unknown'} event` };
  const labels = event?.pull_request?.labels;
  if (!Array.isArray(labels)) return { required: true, reason: 'malformed pull request labels' };
  const names = labels.map((label) => label?.name);
  if (names.some((name) => typeof name !== 'string'))
    return { required: true, reason: 'malformed pull request labels' };
  return names.includes(INTEL_MAC_LABEL)
    ? { required: true, reason: `${INTEL_MAC_LABEL} label` }
    : { required: false, reason: `pull request without ${INTEL_MAC_LABEL}` };
}

/** Drops Intel runner entries from a matrix include list when they are not required. */
export function selectIntelMacMatrix(include, required) {
  if (!Array.isArray(include) || include.length === 0)
    throw new Error('Matrix include must be a non-empty array');
  for (const entry of include) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Matrix entries must be objects');
    if (typeof entry.platform !== 'string' || typeof entry.runner !== 'string')
      throw new Error('Matrix entries need string platform and runner');
  }
  const selected = required
    ? include
    : include.filter((entry) => entry.runner !== INTEL_MAC_RUNNER);
  if (selected.length === 0) throw new Error('Policy cannot select an empty matrix');
  return selected;
}

function main(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8'));
  const decision = decideIntelMacLanes(env.GITHUB_EVENT_NAME ?? '', event);
  const outputs = [`required=${decision.required}`];
  if (env.INTEL_MAC_MATRIX_INCLUDE?.trim()) {
    const include = selectIntelMacMatrix(
      JSON.parse(env.INTEL_MAC_MATRIX_INCLUDE),
      decision.required
    );
    outputs.push(`matrix=${JSON.stringify({ include })}`);
    outputs.push(`platforms=${JSON.stringify(include.map((entry) => entry.platform))}`);
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${outputs.join('\n')}\n`);
  console.log(JSON.stringify(decision));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.env);
