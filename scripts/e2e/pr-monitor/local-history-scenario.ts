import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';

import { snapshotGitFixture } from './local-evidence-fixture.ts';
import { ETA_PR } from './provider-board-fixture.ts';
import { boardRoot, hostButton, projectSection, readBoard, unfoldHistory } from './scenario.ts';
import { isRecord } from './visual-driver.ts';

import type { LocalEvidenceFixture } from './local-evidence-fixture.ts';
import type { NativeScenario } from './scenario.ts';

export interface LocalRestartInput {
  fixture: LocalEvidenceFixture;
  stoppedPids: readonly number[];
  gitWitness: Record<string, string>;
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

/** Real opt-in, real IPC collector and a separate current OS existence probe of owned stopped PIDs. */
export async function captureLocalRestartHistory(
  s: NativeScenario,
  input: LocalRestartInput,
  label: 'before' | 'after'
) {
  const toggle = `Array.from((${projectSection()})?.querySelectorAll('label')??[]).find(e=>e.textContent?.includes('Show local agent sessions'))?.querySelector('input[type="checkbox"], [role="checkbox"]') ?? (${projectSection()})?.querySelector('[role="checkbox"][aria-label^="Show local agent sessions"]')`;
  const checked = `(()=>{const e=(${toggle});return e?.getAttribute('aria-checked')==='true'||e?.checked===true;})()`;
  await s
    .client()
    .waitFor(
      `Boolean(${toggle}) && !${checked}`,
      'fresh native view requires explicit local history consent'
    );
  assert.deepEqual(await snapshotGitFixture(input.fixture), input.gitWitness);
  const transcriptSha256 = sha256(await readFile(input.fixture.sessionPath));
  await s.click(toggle);
  await s
    .client()
    .waitFor(
      `${checked} && (${hostButton('Refresh')})?.disabled===false && Boolean(${boardRoot()})`,
      'explicit local history opt-in completed'
    );
  // After a restart without Actions history the PR can sit in a folded history group.
  await unfoldHistory(s);
  // The original draws agent activity only on active rows; a history row keeps the
  // session in its detail panel, which is asserted below for both cases.
  const row = `${boardRoot()}?.querySelector('[data-pr="${ETA_PR}"]')`;
  await s
    .client()
    .waitFor(
      `Boolean(${row}?.querySelector('.agent-mark') || ${row}?.querySelector('.track.history'))`,
      'explicit local history opt-in completed in the native board'
    );
  const requestedAt = Date.now();
  const board = await readBoard(s, `local-history-${label}-restart`, {
    includeLocalSessions: true,
    requestedAt,
  });
  assert(Date.parse(board.generatedAt) >= requestedAt);
  assert.notEqual(
    board.coverage.localProcesses,
    'unavailable',
    'Fresh native OS process probe was unavailable'
  );
  assert(board.coverage.localProcesses !== undefined && Array.isArray(board.localProcesses));
  const stoppedPidProbe = input.stoppedPids.map((pid) => {
    assert(Number.isSafeInteger(pid) && pid > 0);
    let missing = false;
    try {
      process.kill(pid, 0);
    } catch (error: unknown) {
      assert(isRecord(error) && error.code === 'ESRCH', 'Owned process existence probe failed');
      missing = true;
    }
    assert(missing, 'Previously stopped owned command still exists');
    assert(
      !board.localProcesses!.some((observed) => observed.pid === pid),
      'Restart restored obsolete process liveness'
    );
    return { pid, checkedAt: new Date().toISOString(), exists: false };
  });
  assert.equal(stoppedPidProbe.length, 2);
  const sessions = board.localSessions?.filter(
    (session) =>
      session.worktreeId === s.request.projectId &&
      session.title.includes('TEST local conversation for this pull request')
  );
  assert(
    sessions && sessions.length === 1,
    'Owned transcript did not return as one registered local session'
  );
  const session = sessions[0]!;
  assert(
    Date.parse(session.observedAt) >= requestedAt,
    'Local transcript witness reused an earlier observation'
  );
  assert.notEqual(session.state, 'running', 'Disk history revived a stopped session');
  assert.equal(session.commands?.length ?? 0, 0);
  assert.deepEqual(
    session.events?.map((event) => [event.kind, event.label, event.ok]),
    [
      ['commit', 'git commit', true],
      ['push', 'git push', false],
      ['gate', 'tests', true],
    ]
  );
  const projected = projectRepositoryBoardToInflight(board);
  const pull = projected.prs.find((item) => item.number === ETA_PR);
  assert(pull);
  const projectedSessions = projected.sessions.filter(
    (item) => item.title === session.title && item.branch === session.branch
  );
  assert(projectedSessions.length === 1 && pull.sessionIds.includes(projectedSessions[0]!.id));
  const markers = pull.markers
    .filter((marker) => ['commit', 'push', 'gate'].includes(marker.kind))
    .map((marker) => {
      assert(isRecord(marker) && typeof marker.id === 'string' && marker.id.length > 0);
      return { ...marker, id: marker.id };
    });
  assert.equal(
    markers.length,
    3,
    'Production projection omitted or duplicated the local history markers'
  );
  assert.equal(new Set(markers.map((marker) => marker.id)).size, 3);
  assert(!JSON.stringify(board).includes('ghp_' + 'a'.repeat(32)));
  assert(
    !JSON.stringify(session).includes(input.fixture.localCommitSha),
    'Raw tool output escaped the local summary'
  );
  await s.click(`${boardRoot()}?.querySelector('[data-pr="${ETA_PR}"] .gutter .title')`);
  const panel = `${boardRoot()}?.querySelector('[aria-label="PR ${ETA_PR}"]')`;
  await s
    .client()
    .waitFor(
      `${panel}?.innerText.includes('TEST idle transcript') && ${panel}?.innerText.includes('1 commit not pushed') && !Array.from(${panel}?.querySelectorAll('.local-fact-main')??[]).some(e=>e.textContent?.includes('claude-code')&&e.textContent.includes('running'))`,
      'native local card retains historical activity without stopped process liveness'
    );
  await s.client().screenshot(path.join(s.output, `e11-local-history-${label}-restart.png`));
  await s.click(`${panel}?.querySelector('[aria-label="Close"]')`);
  assert.deepEqual(
    await snapshotGitFixture(input.fixture),
    input.gitWitness,
    'Local-history read modified Git evidence'
  );
  assert.equal(
    sha256(await readFile(input.fixture.sessionPath)),
    transcriptSha256,
    'Local-history read rewrote the transcript'
  );
  return {
    history: {
      session: {
        id: session.id,
        worktreeId: session.worktreeId,
        tool: session.tool,
        title: session.title,
        branch: session.branch,
        start: session.start,
        end: session.end,
        activity: session.activity,
        branchActivity: session.branchActivity,
        events: session.events,
        lastWords: session.lastWords,
        recent: session.recent,
      },
      sessionIds: pull.sessionIds,
      projectedSessionId: projectedSessions[0]!.id,
      markers,
      transcriptSha256,
      gitSha256: sha256(
        JSON.stringify(Object.entries(input.gitWitness).sort(([a], [b]) => a.localeCompare(b)))
      ),
    },
    observedAt: session.observedAt,
    generatedAt: board.generatedAt,
    processCoverage: board.coverage.localProcesses,
    stoppedPidProbe,
    source: 'Owned raw JSONL transcript fixture; paired commit/push/gate records, not a live agent',
  };
}
