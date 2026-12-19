// @vitest-environment node
// Intel macOS lane policy (docs/ci-qualification.md#intel-macos-lanes): one decision
// owner, wired identically into every workflow that can schedule a macos-15-intel job.
import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  decideIntelMacLanes,
  INTEL_MAC_LABEL,
  INTEL_MAC_NIGHTLY_CRON,
  INTEL_MAC_RUNNER,
  selectIntelMacMatrix,
} from '../../scripts/ci/intel-mac-lane-policy.mjs';
import {
  findMissingIntelMacCoverage,
  INTEL_MAC_WORKFLOWS,
} from '../../scripts/ci/intel-mac-release-coverage.mjs';
import {
  INTEL_PACKAGED_PLATFORM,
  PACKAGED_PLATFORMS,
} from '../../scripts/ci/packaged-ci-policy.mts';

interface Job {
  uses?: string;
  permissions?: unknown;
  steps?: { run?: string }[];
  needs?: string | string[];
  if?: string;
  'runs-on'?: unknown;
  strategy?: { matrix?: unknown };
  with?: Record<string, unknown>;
}

const POLICY_WORKFLOW = './.github/workflows/intel-mac-lane-policy.yml';
const POLICY_MATRIX = '${{ fromJSON(needs.intel-policy.outputs.matrix) }}';
const directory = new URL('../../.github/workflows/', import.meta.url);
const workflows = new Map(
  readdirSync(directory)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => {
      const source = parse(readFileSync(new URL(file, directory), 'utf8'));
      return [
        file.replace(/\.ya?ml$/, ''),
        source as { on: Record<string, unknown>; jobs: Record<string, Job> },
      ];
    })
);
const prWorkflows = [...workflows].filter(
  ([, workflow]) => typeof workflow.on === 'object' && 'pull_request' in workflow.on
);
const intelPrWorkflows = prWorkflows.filter(([, workflow]) =>
  JSON.stringify(workflow.jobs).includes(INTEL_MAC_RUNNER)
);

function needsOf(job: Job): string[] {
  return job.needs === undefined ? [] : [job.needs].flat();
}

function matrixInclude(job: Job): { platform: string; runner: string }[] {
  // Runner expressions are resolved by GitHub; any placeholder keeps the JSON shape.
  return JSON.parse(String(job.with?.['matrix-include']).replace(/\$\{\{[^}]*\}\}/g, 'expr'));
}

describe('Intel macOS lane decision', () => {
  const pr = (labels: unknown) => ({ pull_request: { labels } });

  it('is optional only for a pull_request without the opt-in label', () => {
    expect(decideIntelMacLanes('pull_request', pr([])).required).toBe(false);
    expect(decideIntelMacLanes('pull_request', pr([{ name: 'ci:full' }])).required).toBe(false);
    expect(decideIntelMacLanes('pull_request', pr([{ name: INTEL_MAC_LABEL }])).required).toBe(
      true
    );
    for (const event of ['schedule', 'workflow_dispatch', 'push', 'release', 'merge_group', ''])
      expect(decideIntelMacLanes(event, {}).required, event).toBe(true);
  });

  it('fails closed on malformed pull request payloads', () => {
    for (const payload of [{}, pr(undefined), pr('ci:intel'), pr([{}]), pr([{ name: 1 }]), null])
      expect(decideIntelMacLanes('pull_request', payload).required).toBe(true);
  });

  it('drops only Intel runner entries and never yields an empty or malformed matrix', () => {
    const include = [
      { platform: 'darwin-arm64', runner: 'macos-15' },
      { platform: 'darwin-x64', runner: INTEL_MAC_RUNNER },
    ];
    expect(selectIntelMacMatrix(include, true)).toEqual(include);
    expect(selectIntelMacMatrix(include, false)).toEqual([include[0]]);
    expect(() => selectIntelMacMatrix([include[1]], false)).toThrow();
    for (const bad of [[], {}, [null], [{ platform: 'x' }], [{ runner: 'y' }]])
      expect(() => selectIntelMacMatrix(bad, true)).toThrow();
  });
});

describe('Intel macOS lane wiring', () => {
  it('covers exactly the known PR workflows with Intel lanes', () => {
    expect(intelPrWorkflows.map(([name]) => name).sort()).toEqual([
      'electron-packaged-ci',
      'host-process-acceptance',
      'opencode-local-provider-app-launch',
      'opencode-v2-stage1-preflight',
      'runtime-bootstrap-smoke',
    ]);
  });

  it.each(intelPrWorkflows.map(([name]) => name))(
    '%s: Intel jobs depend on the single policy and keep nightly and manual coverage',
    (name) => {
      const workflow = workflows.get(name)!;
      expect(workflow.on.workflow_dispatch, 'manual coverage').not.toBeUndefined();
      expect(workflow.on.schedule).toEqual([{ cron: INTEL_MAC_NIGHTLY_CRON }]);
      expect(workflow.jobs['intel-policy']?.uses).toBe(POLICY_WORKFLOW);
      for (const [id, job] of Object.entries(workflow.jobs)) {
        if (id === 'intel-policy' || !JSON.stringify(job).includes(INTEL_MAC_RUNNER)) continue;
        // A literal Intel runner is allowed only behind the policy output.
        expect(job['runs-on'], `${name}.${id}`).toBe(INTEL_MAC_RUNNER);
        expect(needsOf(job), `${name}.${id}`).toContain('intel-policy');
        expect(job.if, `${name}.${id}`).toBe("needs.intel-policy.outputs.required == 'true'");
      }
      const matrixJobs = Object.entries(workflow.jobs).filter(
        ([, job]) => job.strategy?.matrix === POLICY_MATRIX
      );
      if (workflow.jobs['intel-policy']!.with?.['matrix-include'] !== undefined) {
        expect(matrixJobs.length, name).toBeGreaterThan(0);
        expect(
          matrixInclude(workflow.jobs['intel-policy']!).map((entry) => entry.runner)
        ).toContain(INTEL_MAC_RUNNER);
      }
      for (const [id, job] of matrixJobs) {
        expect(needsOf(job), `${name}.${id}`).toContain('intel-policy');
        expect(job['runs-on'], `${name}.${id}`).toBe('${{ matrix.runner }}');
      }
    }
  );

  it('keeps the packaged gate tied to the exact platform list', () => {
    const jobs = workflows.get('electron-packaged-ci')!.jobs;
    const include = matrixInclude(jobs['intel-policy']!);
    expect(include.map((entry) => entry.platform)).toEqual([...PACKAGED_PLATFORMS]);
    expect(
      include.filter((entry) => entry.runner === INTEL_MAC_RUNNER).map((entry) => entry.platform)
    ).toEqual([INTEL_PACKAGED_PLATFORM]);
    expect(needsOf(jobs['packaged-full-gate']!)).toEqual([
      'packaged-scope',
      'intel-policy',
      'packaged-smoke',
    ]);
  });

  it('never routes release or signing Intel builds through the optional policy', () => {
    for (const name of ['release', 'macos-signing-qualification']) {
      const text = JSON.stringify(workflows.get(name)!.jobs);
      expect(text, name).toContain(INTEL_MAC_RUNNER);
      expect(text, name).not.toContain('intel-mac-lane-policy');
    }
  });

  it('gates release builds on green Intel runs of every Intel workflow', () => {
    expect([...INTEL_MAC_WORKFLOWS]).toEqual(
      intelPrWorkflows.map(([name]) => `${name}.yml`).sort()
    );
    const jobs = workflows.get('release')!.jobs;
    const gate = jobs['intel-mac-coverage']!;
    expect(gate.permissions).toEqual({ actions: 'read', contents: 'read' });
    expect(gate.steps?.some((step) => step.run === 'node scripts/ci/intel-mac-release-coverage.mjs')).toBe(
      true
    );
    expect(needsOf(jobs.build!)).toContain('intel-mac-coverage');
  });
});

describe('Intel macOS release coverage', () => {
  const sha = 'a'.repeat(40);
  const green = (event: string, head = sha) => ({ head_sha: head, conclusion: 'success', event });
  const all = (runs: unknown) =>
    Object.fromEntries(INTEL_MAC_WORKFLOWS.map((workflow) => [workflow, runs]));

  it('accepts only green schedule or manual runs on the release commit', () => {
    expect(findMissingIntelMacCoverage(all([green('schedule')]), sha)).toEqual([]);
    expect(findMissingIntelMacCoverage(all([green('push'), green('workflow_dispatch')]), sha)).toEqual(
      []
    );
    for (const runs of [
      [],
      [green('push')],
      [green('pull_request')],
      [green('schedule', 'b'.repeat(40))],
      [{ ...green('schedule'), conclusion: 'failure' }],
      undefined,
    ])
      expect(findMissingIntelMacCoverage(all(runs), sha)).toEqual([...INTEL_MAC_WORKFLOWS]);
  });

  it('reports each workflow that lacks coverage', () => {
    const runs = { ...all([green('schedule')]), [INTEL_MAC_WORKFLOWS[0]!]: [] };
    expect(findMissingIntelMacCoverage(runs, sha)).toEqual([INTEL_MAC_WORKFLOWS[0]]);
  });
});
