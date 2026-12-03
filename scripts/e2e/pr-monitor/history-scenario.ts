import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';

import { ETA_PR } from './provider-board-fixture.ts';
import { boardRoot, unfoldHistory } from './scenario.ts';
import { isRecord, pause } from './visual-driver.ts';

import type { NativeScenario } from './scenario.ts';
import type { RepositoryBoardSnapshot } from '@pr-monitor/core';

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const requiredText = (value: unknown): string => {
  assert(typeof value === 'string' && value.length > 0);
  return value;
};
const optionalText = (value: unknown) => (value == null ? null : requiredText(value));
const requiredId = (value: unknown): number => {
  assert(typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
  return value;
};

/** Compare actual provider facts, durable DTO and restored public board without mutable display fields. */
export function historyRunFacts(value: unknown) {
  assert(isRecord(value) && Array.isArray(value.jobs));
  return {
    id: requiredId(value.id),
    nodeId: optionalText(value.nodeId),
    workflowId: requiredId(value.workflowId),
    attempt: requiredId(value.attempt),
    repositoryId: requiredText(value.repositoryId),
    repositoryDatabaseId: value.repositoryDatabaseId ?? null,
    headRepositoryId: requiredText(value.headRepositoryId),
    headRepositoryDatabaseId: value.headRepositoryDatabaseId ?? null,
    headSha: requiredText(value.headSha),
    event: requiredText(value.event),
    headBranch: requiredText(value.headBranch),
    createdAt: requiredText(value.createdAt),
    startedAt: requiredText(value.startedAt),
    updatedAt: requiredText(value.updatedAt),
    conclusion: requiredText(value.conclusion),
    definitionPath: optionalText(value.definitionPath),
    jobs: value.jobs
      .map((job: unknown) => {
        assert(isRecord(job));
        return {
          id: requiredId(job.id),
          name: requiredText(job.name),
          conclusion: requiredText(job.conclusion),
          createdAt: optionalText(job.createdAt),
          startedAt: optionalText(job.startedAt),
          completedAt: optionalText(job.completedAt),
        };
      })
      .sort((a, b) => a.id - b.id),
  };
}

export type HistoryRunFacts = ReturnType<typeof historyRunFacts>;

export async function waitForNativeHistory(
  s: NativeScenario,
  userData: string,
  source: RepositoryBoardSnapshot
) {
  const pull = source.pullRequests.find((item) => item.number === ETA_PR);
  const run = pull?.ci?.runs.find((item) => item.id === 90);
  assert(pull && run && run.status === 'completed' && run.jobsCoverage === 'complete');
  const expected = historyRunFacts(run);
  assert.equal(expected.jobs.length, 2);
  const status = await s
    .client()
    .evaluate(`window.electronAPI.prMonitor.describe(${JSON.stringify(s.request)})`);
  assert(isRecord(status) && status.ok === true && isRecord(status.value));
  assert(
    status.value.connected === true && ['cli', 'device'].includes(String(status.value.accountKind))
  );
  // Both raw authorization fixtures expose immutable /user id 123. No credential is read here.
  const scopeHash = sha256(
    JSON.stringify([
      s.request.contextId,
      s.request.projectId,
      'github.com',
      status.value.accountKind,
      '123',
      source.repositoryId,
    ])
  );
  const directory = path.join(userData, 'data', 'pr-monitor-history', scopeHash);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const files = await readdir(directory).catch((error: unknown) => {
      if (isRecord(error) && error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of files.filter((name) => /^[a-f0-9]{64}\.json$/.test(name))) {
      const bytes = await readFile(path.join(directory, file));
      const checkpoint: unknown = JSON.parse(bytes.toString('utf8'));
      assert(
        isRecord(checkpoint) && checkpoint.version === 1 && Array.isArray(checkpoint.terminal)
      );
      assert.equal(checkpoint.repositoryId, source.repositoryId);
      assert.equal(file, sha256(requiredText(checkpoint.policyKey)) + '.json');
      const matches = checkpoint.terminal.filter(
        (item: unknown) =>
          isRecord(item) &&
          item.pullRequestNodeId === pull.nodeId &&
          item.pullRequestNumber === ETA_PR &&
          item.kind === 'checks' &&
          isRecord(item.run) &&
          item.run.id === 90
      );
      if (matches.length === 0) continue;
      assert.equal(matches.length, 1, 'Production history file duplicated the completed execution');
      const retained: unknown = matches[0];
      assert(isRecord(retained));
      assert.equal(retained.headRepositoryId, pull.headRepositoryId);
      assert.equal(retained.targetSha, pull.headSha);
      assert.deepEqual(
        historyRunFacts(retained.run),
        expected,
        'Durable history changed original run/job facts'
      );
      assert(Date.parse(requiredText(checkpoint.savedAt)) >= Date.parse(expected.updatedAt));
      assert(
        !Array.isArray(checkpoint.pending) ||
          !checkpoint.pending.some(
            (item: unknown) =>
              isRecord(item) && isRecord(item.run) && item.run.id === 90 && item.run.attempt === 1
          ),
        'Completed execution remained a pending checkpoint'
      );
      return {
        file: path.join(directory, file),
        receipt: {
          relativeFile: `pr-monitor-history/${scopeHash}/${file}`,
          sha256: sha256(bytes),
          savedAt: checkpoint.savedAt,
          repositoryId: source.repositoryId,
          pullRequestNodeId: pull.nodeId,
          pullRequestNumber: ETA_PR,
          targetSha: pull.headSha,
          run: expected,
        },
      };
    }
    await pause(150);
  }
  throw new Error(
    'Authorized native board did not commit run 90 to its account/project/repository history file'
  );
}

export async function assertNativeHistorySurvived(
  witness: Awaited<ReturnType<typeof waitForNativeHistory>>
) {
  const bytes = await readFile(witness.file);
  const checkpoint: unknown = JSON.parse(bytes.toString('utf8'));
  assert(isRecord(checkpoint) && Array.isArray(checkpoint.terminal));
  const terminal = checkpoint.terminal.filter(
    (item: unknown) =>
      isRecord(item) &&
      item.pullRequestNodeId === witness.receipt.pullRequestNodeId &&
      item.targetSha === witness.receipt.targetSha &&
      item.kind === 'checks' &&
      isRecord(item.run) &&
      item.run.id === witness.receipt.run.id &&
      item.run.attempt === witness.receipt.run.attempt
  );
  assert.equal(
    terminal.length,
    1,
    'Normal process disposal lost the durable history before reconnect'
  );
  assert(isRecord(terminal[0]));
  assert.deepEqual(historyRunFacts(terminal[0].run), witness.receipt.run);
  // A final ordinary poll may legitimately update savedAt before process exit.
  return { sha256: sha256(bytes), savedAt: checkpoint.savedAt };
}

export function assertRestoredHistory(board: RepositoryBoardSnapshot, expected: HistoryRunFacts) {
  const pull = board.pullRequests.find((item) => item.number === ETA_PR);
  assert(pull?.ci);
  const retained = pull.ci.history?.filter(
    (item) => item.run.id === expected.id && item.run.attempt === expected.attempt
  );
  assert(
    retained && retained.length === 1,
    'Fresh process did not restore exactly one terminal history execution'
  );
  assert.equal(retained[0]!.pullRequestNodeId, pull.nodeId);
  assert.equal(retained[0]!.headRepositoryId, expected.headRepositoryId);
  assert.equal(retained[0]!.targetSha, expected.headSha);
  assert.equal(retained[0]!.kind, 'checks');
  assert.deepEqual(historyRunFacts(retained[0]!.run), expected);
  assert.equal(retained[0]!.run.status, 'completed');
  assert.equal(pull.ci.historyCoverage, 'partial');
  assert.notEqual(pull.ci.coverage, 'complete');
  assert.notEqual(pull.ci.mergeStateConfirmed, true);
  assert.equal(pull.ci.checks?.length ?? 0, 0);
  assert(
    pull.ci.runs.every((run) => run.status === 'completed'),
    'Disk history revived pending/running CI'
  );
  const projected = projectRepositoryBoardToInflight(board).prs.find(
    (item) => item.number === ETA_PR
  );
  assert(projected);
  const runKey = JSON.stringify([
    expected.repositoryId,
    expected.workflowId,
    expected.id,
    expected.attempt,
    expected.headSha,
    'checks',
  ]);
  const span = projected.spans.find((item) => item.id === runKey);
  assert(span && span.current === false && span.outcome === 'success');
  assert.equal(span.start, expected.startedAt);
  assert.equal(span.end, expected.updatedAt);
  assert(!projected.spans.some((item) => item.kind === 'ready'));
  assert(
    !projected.needsYou.includes('ready-to-merge'),
    'Historical green CI granted current readiness'
  );
  return {
    runKey,
    historyCoverage: pull.ci.historyCoverage,
    current: span.current,
    start: span.start,
    end: span.end,
  };
}

/** Select the exact production-projected execution through the real original detail/run controls. */
export async function captureNativeHistoryGraph(
  s: NativeScenario,
  board: RepositoryBoardSnapshot,
  runKey: string,
  screenshot: string
) {
  const pull = projectRepositoryBoardToInflight(board).prs.find((item) => item.number === ETA_PR);
  assert(pull);
  const paths = pull.spans
    .filter((span) => span.kind !== 'local')
    .toReversed()
    .filter((span) => (span.lanes?.length ?? 0) > 0);
  const index = paths.findIndex((span) => span.id === runKey);
  assert(index >= 0);
  // Restored partial history can place the PR in a folded history group.
  await unfoldHistory(s);
  await s.click(`${boardRoot()}?.querySelector('[data-pr="${ETA_PR}"] .gutter .title')`);
  const panel = `${boardRoot()}?.querySelector('[aria-label="PR ${ETA_PR}"]')`;
  await s
    .client()
    .waitFor(
      `${panel}?.querySelectorAll('button.path-item').length===${paths.length}`,
      'retained execution in the native detail path'
    );
  await s.click(`${panel}?.querySelectorAll('button.path-item')[${index}]`);
  const sheet = `${boardRoot()}?.querySelector('[aria-label="Run graph"]')`;
  await s
    .client()
    .waitFor(
      `${sheet}?.querySelector('.sheet-outcome')?.textContent==='success' && ${sheet}?.querySelectorAll('.node-name').length>=2`,
      'native completed run graph with original jobs'
    );
  const facts = await s
    .client()
    .evaluate(
      `(()=>{const e=${sheet};return {outcome:e.querySelector('.sheet-outcome').textContent,facts:e.querySelector('.sheet-facts').textContent,jobs:Array.from(e.querySelectorAll('.node')).map(n=>({name:n.querySelector('.node-name')?.textContent,time:n.querySelector('.node-time')?.textContent})).sort((a,b)=>a.name.localeCompare(b.name))};})()`
    );
  assert(isRecord(facts) && Array.isArray(facts.jobs) && facts.jobs.length >= 2);
  assert(String(facts.facts).includes('wall clock') && !String(facts.facts).includes('so far'));
  await s.client().screenshot(path.join(s.output, screenshot));
  await s.click(`${boardRoot()}?.querySelector('[aria-label="Close run graph"]')`);
  await s.click(`${panel}?.querySelector('[aria-label="Close"]')`);
  return facts;
}
