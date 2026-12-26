// Release gate for Intel macOS (darwin-x64) coverage that PRs no longer run.
// Policy: docs/ci-qualification.md#intel-macos-lanes.
// Dependency-free so the release job runs it on the runner's own Node.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Every workflow that schedules macos-15-intel lanes through the lane policy.
// test/workflows/intelMacLanePolicy.test.ts keeps this list in sync.
export const INTEL_MAC_WORKFLOWS = [
  'electron-packaged-ci.yml',
  'host-process-acceptance.yml',
  'opencode-local-provider-app-launch.yml',
  'opencode-v2-stage1-preflight.yml',
  'runtime-bootstrap-smoke.yml',
];

// Only these events always run the Intel lanes; a push run may be path-scoped.
export const INTEL_MAC_COVERAGE_EVENTS = ['schedule', 'workflow_dispatch'];

/** Returns the workflow files that have no qualifying green run for the commit. */
export function findMissingIntelMacCoverage(runsByWorkflow, headSha) {
  return INTEL_MAC_WORKFLOWS.filter((workflow) => {
    const runs = runsByWorkflow[workflow];
    if (!Array.isArray(runs)) return true;
    return !runs.some(
      (run) =>
        run?.head_sha === headSha &&
        run?.conclusion === 'success' &&
        INTEL_MAC_COVERAGE_EVENTS.includes(run?.event)
    );
  });
}

function fetchSuccessfulRuns(repository, workflow, headSha) {
  const output = execFileSync(
    'gh',
    [
      'api',
      `repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${headSha}&status=success&per_page=100`,
      '--jq',
      '.workflow_runs',
    ],
    { encoding: 'utf8' }
  );
  return JSON.parse(output);
}

function main(env) {
  const repository = env.GITHUB_REPOSITORY;
  const headSha = env.GITHUB_SHA;
  if (!repository || !headSha) throw new Error('GITHUB_REPOSITORY and GITHUB_SHA are required');
  const runsByWorkflow = Object.fromEntries(
    INTEL_MAC_WORKFLOWS.map((workflow) => [
      workflow,
      fetchSuccessfulRuns(repository, workflow, headSha),
    ])
  );
  const missing = findMissingIntelMacCoverage(runsByWorkflow, headSha);
  if (missing.length === 0) {
    console.log(`Intel macOS coverage is green for ${headSha}`);
    return;
  }
  const ref = env.GITHUB_REF_NAME || '<release branch>';
  console.error(
    [
      `No successful schedule or workflow_dispatch run on release commit ${headSha} for:`,
      ...missing.map((workflow) => `  - ${workflow}`),
      'Nightly runs cover only the default branch head. Run them on the release commit:',
      ...missing.map((workflow) => `  gh workflow run ${workflow} --ref ${ref}`),
      'Wait until they are green, then dispatch the release again.',
    ].join('\n')
  );
  process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.env);
