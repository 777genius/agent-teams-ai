import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { buildInflightRows, projectRepositoryBoardToInflight } from '@pr-monitor/core';

import {
  DEFINITION_BLOB,
  PR_DEFINITION_BLOB,
  workflowDefinitionCommit,
} from './provider-actions-fixture.ts';
import {
  INVENTORY_OPEN_COUNT,
  QUEUE_HEAD,
  QUEUE_MERGE,
  REQUEUE_HEAD,
} from './provider-board-fixture.ts';
import {
  assertHostLink,
  boardRoot,
  readBoard,
  readBoardWithAudit,
  refresh,
  unfoldHistory,
} from './scenario.ts';
import { isRecord, VisualBoard } from './visual-driver.ts';

import type { FixturePhase } from './fixture-state.ts';
import type { NativeScenario } from './scenario.ts';

const panel = (number: number) => `${boardRoot()}?.querySelector('[aria-label="PR ${number}"]')`;
const row = (number: number) => `${boardRoot()}?.querySelector('[data-pr="${number}"]')`;

async function closeDetail(s: NativeScenario): Promise<void> {
  const close = `${boardRoot()}?.querySelector('.panel [aria-label="Close"]')`;
  if (await s.client().evaluate(`Boolean(${close})`)) await s.click(close);
}

export async function qualifyWorkflowDefinition(s: NativeScenario): Promise<string[]> {
  const { source, calls } = await readBoardWithAudit(s, 'executed-pr-workflow');
  const run = source.pullRequests
    .find((pull) => pull.number === 3)
    ?.ci?.runs.find((item) => item.id === 40 && item.attempt === 2);
  assert(run?.definition, 'Actual PR execution did not acquire its proven workflow definition');
  assert.equal(run.status, 'completed', 'Positive workflow graph witness requires a completed run');
  assert.equal(
    run.conclusion,
    'success',
    'Positive workflow graph witness requires a successful run'
  );
  assert.equal(run.definition.blobSha, PR_DEFINITION_BLOB);
  assert.equal(run.definition.commitSha, workflowDefinitionCommit('fixture', 40));
  assert.notEqual(
    run.definition.commitSha,
    run.headSha,
    'PR head was substituted for the executed workflow revision'
  );
  assert.equal(run.definition.runBinding?.runId, run.id);
  assert.equal(run.definition.runBinding?.attempt, run.attempt);
  assert.equal(run.definition.runBinding?.headSha, run.headSha);
  const span = projectRepositoryBoardToInflight(source)
    .prs.find((pull) => pull.number === 3)
    ?.spans.find((item) => item.kind === 'checks' && item.current === true);
  assert(span);
  assert.equal(span.outcome, 'success', 'Current proven attempt is not a successful stage');
  assert.deepEqual(
    span.workflow?.map((job) => [job.id, job.needs]),
    [
      ['prepare', []],
      ['matrix', ['prepare']],
    ]
  );
  const proofCalls = calls.filter((event) => event.operation === 'RepositoryBoardWorkflowFiles');
  assert(
    proofCalls.length > 0,
    'Native board read did not traverse the workflow-file GraphQL adapter'
  );
  assert(
    proofCalls.every(
      (event) => typeof event.nodes === 'number' && event.nodes > 0 && event.nodes <= 2
    )
  );
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector('[aria-label="Run graph"]')?.innerText.includes('TEST prepare') && ${boardRoot()}?.querySelector('[aria-label="Run graph"]')?.innerText.includes('TEST matrix')`,
      'both declared PR jobs in the actual native run graph'
    );
  assert.equal(
    await s
      .client()
      .evaluate(
        `${boardRoot()}?.querySelector('[aria-label="Run graph"] .sheet-outcome')?.textContent?.trim()`
      ),
    'success',
    'Run graph selected the failed prior attempt instead of the current proven attempt'
  );
  assert.equal(
    await s
      .client()
      .evaluate(
        `Boolean(${boardRoot()}?.querySelector('[aria-label="Run graph"] svg.edges path'))`
      ),
    true,
    'Native graph did not render the declared dependency edge'
  );
  // Raw fixture run 40 has attempt 2 / matrix job 202; attempt 1 uses job 201.
  const runUrl = 'https://github.com/test/fixture/actions/runs/40/attempts/2';
  const jobUrl = 'https://github.com/TEST/fixture/actions/runs/40/job/202';
  assert.equal(run.url, runUrl);
  assert.equal(run.jobs.find((job) => job.id === 202)?.url, jobUrl);
  const graph = `${boardRoot()}?.querySelector('[aria-label="Run graph"]')`;
  await assertHostLink(
    s,
    'current-attempt matrix job',
    `Array.from((${graph})?.querySelectorAll('.node')??[]).find(e=>e.getAttribute('aria-label')?.startsWith('TEST matrix'))`,
    jobUrl
  );
  await assertHostLink(
    s,
    'exact run attempt on GitHub',
    `Array.from((${graph})?.querySelectorAll('button')??[]).find(e=>e.textContent?.trim()==='Open on GitHub')`,
    runUrl
  );
  await s.client().screenshot(path.join(s.output, 'e07-executed-pr-workflow.png'));
  await writeFile(
    path.join(s.output, 'e07-workflow-definition.json'),
    JSON.stringify(
      {
        run: { id: run.id, attempt: run.attempt, headSha: run.headSha },
        definition: run.definition,
        workflow: span.workflow,
        proofBatches: proofCalls.map((event) => event.nodes),
      },
      null,
      2
    )
  );
  return [
    'E07: real PR execution-file GraphQL identity, immutable source revision distinct from head, matching attempt/run/head binding, declared prepare → matrix DAG; actual job and Open on GitHub clicks reach the exact current job/run/attempt through native host validation',
  ];
}

export async function qualifyInventory(s: NativeScenario): Promise<string[]> {
  await s.phase('inventory');
  await refresh(s);
  const board = new VisualBoard(s.client(), boardRoot());
  await board.choose('Grouping', 'No grouping');
  await board.choose('Ordering', 'PR number');
  await unfoldHistory(s);
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelectorAll('[data-pr]').length===303 && ${boardRoot()}?.innerText.includes('TEST oldest open 2020')`,
      'all open and recent history rows, including the oldest PR, after expanding collapsed sections'
    );
  const { source, calls } = await readBoardWithAudit(s, 'inventory-proof');
  assert.equal(
    source.pullRequests.filter((pull) => pull.state === 'open').length,
    INVENTORY_OPEN_COUNT
  );
  assert.equal(new Set(source.pullRequests.map((pull) => pull.number)).size, 303);
  assert.equal(source.coverage.openPullRequests, 'complete');
  assert.equal(source.coverage.historyPullRequests, 'complete');
  assert(
    source.pullRequests.some(
      (pull) => pull.number === 1000 && pull.state === 'open' && pull.updatedAt.startsWith('2020-')
    )
  );
  const draft = source.pullRequests.find((pull) => pull.number === 1001);
  assert(draft?.draft);
  assert.equal(draft.baseBranch, 'release/TEST');
  assert.equal(draft.headBranch, 'TEST-page-1001');
  assert.equal(draft.title, 'TEST release branch draft');
  assert(source.pullRequests.some((pull) => pull.number === 900 && pull.state === 'merged'));
  assert(source.pullRequests.some((pull) => pull.number === 901 && pull.state === 'closed'));
  const inventory = calls.filter((event) => event.operation === 'RepositoryBoardInventory');
  assert.equal(
    inventory.length,
    6,
    'Board inventory must use five pages plus one final grant identity check'
  );
  const boardInventory = inventory.slice(0, -1);
  const identity = inventory.at(-1)!;
  assert.deepEqual(
    boardInventory
      .filter((event) => Array.isArray(event.states) && event.states.includes('OPEN'))
      .map((event) => event.after),
    [null, 'TEST-open-100', 'TEST-open-200', 'TEST-open-300']
  );
  assert.equal(boardInventory.length, 5, 'Inventory must page open and history separately');
  assert.deepEqual(identity.states, ['OPEN']);
  assert.equal(identity.after, null);
  assert.equal(identity.repository, 'fixture');
  const details = calls.filter((event) => event.operation === 'RepositoryBoardPullRequestDetails');
  assert.equal(details.length, 31, 'Details must use bounded batches, not one request per PR');
  assert(details.every((event) => typeof event.nodes === 'number' && event.nodes <= 10));
  assert(
    calls.indexOf(identity) > calls.indexOf(details.at(-1)!),
    'Grant identity must be revalidated after the board source read'
  );
  const restReads = calls.filter((event) => typeof event.responseStatus === 'number');
  assert(restReads.length <= 40, 'Large inventory caused unbounded per-PR REST fanout');
  assert(source.pullRequests.some((pull) => pull.ci === undefined || pull.ci.stale === true));
  assert(
    source.issues.some((issue) => issue.code === 'truncated'),
    'Bounded CI enrichment did not disclose partial coverage'
  );
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector('.tb-stamp')?.innerText.toLowerCase().includes('partial')`,
      'partial CI evidence is visible despite complete inventory'
    );

  await s.click(`${row(1001)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(
      `${row(1001)}?.classList.contains('selected') && ${panel(1001)}?.querySelector('h2')?.textContent === ${JSON.stringify(draft.title)} && ${panel(1001)}?.querySelector('.panel-branch')?.textContent === ${JSON.stringify(draft.headBranch)} && ${panel(1001)}?.querySelector('.callout-main')?.textContent?.startsWith('Draft')`,
      'selected draft PR detail with its actual title, head branch and Draft state'
    );
  await closeDetail(s);
  await board.choose('Ordering', 'Created');
  await s.click(`${row(1299)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(
      `${panel(1299)}?.innerText.includes('TEST paginated pull request 1299')`,
      'last raw inventory page is scrollable and selectable'
    );
  const scroll = await s.client().evaluate(`${boardRoot()}?.querySelector('.scroller')?.scrollTop`);
  assert(typeof scroll === 'number' && scroll > 0, 'Large inventory was not actually scrolled');
  await s.client().screenshot(path.join(s.output, 'e05-last-page-selected.png'));
  await closeDetail(s);
  const openSection = `Array.from(${boardRoot()}.querySelectorAll('.section-head')).find(e=>e.querySelector('.section-name')?.textContent?.trim()==='Open work')`;
  await s.click(openSection);
  await s
    .client()
    .waitFor(
      `(${openSection})?.closest('.section')?.classList.contains('collapsed')`,
      'open group folds'
    );
  await s
    .client()
    .waitFor(
      `(${openSection})?.closest('.section')?.getBoundingClientRect().height<100`,
      'folded group rows are actually clipped from view'
    );
  await s.click(openSection);
  await s
    .client()
    .waitFor(
      `Boolean(${row(1299)}) && Boolean(${row(900)}) && Boolean(${row(901)})`,
      'unfold retains every terminal and last-page row'
    );
  await board.choose('Ordering', 'PR number');
  await board.choose('Grouping', 'Stage');
  await writeFile(
    path.join(s.output, 'e05-inventory.json'),
    JSON.stringify(
      {
        open: INVENTORY_OPEN_COUNT,
        recentTerminal: 2,
        coverage: source.coverage,
        issues: source.issues,
        openCursors: boardInventory.map((event) => event.after),
        finalIdentityCalls: 1,
        detailBatchCalls: details.length,
        restReads: restReads.length,
        actualScrollTop: scroll,
      },
      null,
      2
    )
  );
  return [
    'E05: 301 raw paginated open PRs plus recent merged/closed, an old open PR and a draft release branch; all 303 actual rows, grouping/folding/last-page scroll, complete inventory with visible bounded CI coverage',
  ];
}

export async function qualifyQueueAndHistory(
  s: NativeScenario,
  options: { workflowDefinitions: boolean }
): Promise<string[]> {
  const transitions: unknown[] = [];
  const advance = async (phase: FixturePhase, visible?: string) => {
    await closeDetail(s);
    await s.phase(phase);
    await refresh(s, visible);
    const source = await readBoard(s, phase);
    const snapshot = projectRepositoryBoardToInflight(source);
    const pr = source.pullRequests.find((pull) => pull.number === 3);
    const projected = snapshot.prs.find((pull) => pull.number === 3);
    assert(pr && projected);
    transitions.push({
      phase,
      queue: pr.queue,
      ciQueue: pr.ci?.queue,
      spans: projected.spans,
      markers: projected.markers,
      readiness: projected.needsYou,
    });
    return { source, snapshot, pr, projected };
  };
  const ready = await advance('queue-ready');
  // Stage grouping folds Quiet by default. Open the real disclosure before
  // asking for the stacked child's visible text or clicking its row.
  await unfoldHistory(s);
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.innerText.includes('TEST proven stacked child')`,
      'current stacked child is visible after opening folded groups'
    );
  assert.equal(ready.pr.queue, null);
  assert(
    ready.projected.needsYou.includes('ready-to-merge'),
    'Complete current-head green policy did not produce observed ready state'
  );
  await s.click(`${row(6)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(
      `${panel(6)}?.innerText.includes('2 of 2') && ${panel(6)}.innerText.includes('on #3')`,
      'proven same-repository stack parent'
    );
  assert.equal(ready.snapshot.prs.find((pull) => pull.number === 6)?.stackParent, 3);
  await assertHostLink(
    s,
    'stack parent PR',
    `Array.from(${panel(6)}?.querySelectorAll('.fact-row')??[]).find(e=>e.querySelector('dt')?.textContent==='Stack')?.querySelector('a.pr-link')`,
    'https://github.com/test/fixture/pull/3'
  );

  assert.equal(
    ready.snapshot.prs.find((pull) => pull.number === 8)?.stackParent,
    null,
    'Foreign fork branch fabricated a stack parent'
  );
  await closeDetail(s);
  await s.click(`${row(8)}?.querySelector('.gutter .title')`);
  assert.equal(await s.client().evaluate(`${panel(8)}?.innerText.includes('on #7')`), false);

  const queued = await advance('queue-queued');
  assert.equal(queued.pr.queue?.position, 2);
  assert.equal(queued.pr.ci?.queue?.headSha, QUEUE_HEAD);
  assert.equal(queued.pr.ci.queue.runs[0]?.status, 'queued');
  await s.click(`${row(3)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(`${panel(3)}?.innerText.includes('2nd in queue')`, 'provider queue position');
  assert(!queued.projected.needsYou.includes('ready-to-merge'));

  const running = await advance(
    'queue-running',
    `${boardRoot()}?.innerText.includes('Merge queue')`
  );
  const queueSpan = running.projected.spans.find(
    (span) => span.kind === 'queue' && span.current === true
  );
  assert(queueSpan && queueSpan.outcome === 'running' && queueSpan.lanes?.length === 2);
  const definition = running.pr.ci?.queue?.runs[0]?.definition;
  if (options.workflowDefinitions) {
    assert.equal(definition?.blobSha, DEFINITION_BLOB);
    assert.equal(
      queueSpan.stageHistory?.sampleCount,
      3,
      'Comparable successful source runs did not feed stage history'
    );
    assert(
      queueSpan.calibration && queueSpan.calibration.sampleCount > 0,
      'Comparable completed jobs did not feed original replay calibration'
    );
    assert(queueSpan.calibration.errorBandSeconds !== null);
  } else {
    assert.equal(definition, undefined, 'Device Flow acquired a private workflow definition');
    assert.equal(queueSpan.workflow, null);
    assert.equal(queueSpan.historyKey, null);
    assert.equal(queueSpan.stageHistory, undefined);
    assert.equal(queueSpan.calibration?.state, 'uncalibrated');
    assert.equal(queueSpan.calibration.sampleCount, 0);
    assert.equal(queueSpan.calibration.factor, 1);
    assert.equal(queueSpan.calibration.errorBandSeconds, null);
  }
  // The provider reports #3 at position 2 with no observed position 1 and no
  // shipping history. The engine's queue rule then must not infer a predecessor
  // or merge time; calibrated forecast tooltips are witnessed in E09.
  const runningRow = buildInflightRows(running.snapshot, Date.now()).find(
    (item) => item.pr.number === 3
  );
  assert(runningRow, 'Running merge group row is missing');
  assert.deepEqual(
    runningRow.forecast.segments,
    [],
    'Queue forecast inferred an unobserved predecessor or shipping history'
  );
  assert.equal(
    await s.client().evaluate(`Boolean(${row(3)}?.querySelector('.proj-end'))`),
    false,
    'Board rendered a queue forecast without a known contiguous provider prefix'
  );
  await s.click(`${row(3)}?.querySelector('.gutter .title')`);
  const graph = `Array.from(${panel(3)}?.querySelectorAll('button.path-item')??[]).find(e=>e.textContent?.includes('TEST Merge group 1'))`;
  await s.click(graph);
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector('[aria-label="Run graph"]')?.innerText.includes('TEST gate') && ${boardRoot()}.querySelector('[aria-label="Run graph"]').innerText.includes('TEST verify')`,
      'actual merge-group execution and both raw job nodes'
    );
  if (!options.workflowDefinitions)
    assert.equal(
      await s
        .client()
        .evaluate(
          `Boolean(${boardRoot()}?.querySelector('[aria-label="Run graph"] svg.edges path'))`
        ),
      false,
      'Observed job timing fabricated a workflow dependency edge'
    );
  await s.client().screenshot(path.join(s.output, 'e08-merge-group-graph.png'));
  await s.click(`${boardRoot()}?.querySelector('[aria-label="Close run graph"]')`);

  const cancelled = await advance('queue-cancelled');
  assert(
    cancelled.projected.spans.some(
      (span) => span.kind === 'queue' && span.current === true && span.outcome === 'cancelled'
    )
  );
  const ejected = await advance('queue-ejected');
  assert.equal(ejected.pr.queue, null);
  assert.equal(ejected.pr.ci?.queue, undefined);
  assert(ejected.projected.markers.some((marker) => marker.kind === 'ejected'));
  assert(
    ejected.projected.spans.some(
      (span) => span.kind === 'queue' && span.current === false && span.outcome === 'cancelled'
    ),
    'Observed cancelled group history vanished on ejection'
  );
  await s.client().waitFor(`${row(3)}?.innerText.includes('ejected 1×')`, 'actual ejection chip');
  const requeued = await advance('queue-requeued');
  assert.equal(requeued.pr.queue?.position, 1);
  assert.equal(requeued.pr.ci?.queue?.headSha, REQUEUE_HEAD);
  assert.equal(requeued.pr.ci.queue.runs[0]?.id, 71);
  assert.equal(
    requeued.projected.spans.filter((span) => span.kind === 'queue').length,
    2,
    'Requeue overwrote prior group instead of creating its own interval'
  );
  await s.click(`${row(3)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(
      `${panel(3)}?.innerText.includes('1st in queue') && ${panel(3)}.innerText.includes('TEST Merge group 2')`,
      'new provider entry/head in original detail'
    );
  const succeeded = await advance('queue-succeeded');
  assert(
    succeeded.projected.spans.some(
      (span) => span.kind === 'queue' && span.current === true && span.outcome === 'success'
    )
  );
  const merged = await advance('queue-merged');
  assert.equal(merged.pr.state, 'merged');
  assert.equal(merged.pr.mergeCommitSha, QUEUE_MERGE);
  assert.equal(merged.pr.queue, null);
  assert(merged.projected.markers.some((marker) => marker.kind === 'merged'));
  assert.equal(
    merged.projected.spans.filter((span) => span.kind === 'queue' && span.current === false).length,
    2,
    'Merge lost either observed group interval'
  );
  assert(
    !merged.projected.spans.some((span) => span.kind === 'deploy'),
    'Merge-only evidence fabricated a deployment'
  );
  await unfoldHistory(s);
  await s
    .client()
    .waitFor(
      `${row(3)}?.innerText.includes('TEST deterministic pull request')`,
      'merged row remains in recent shipped history'
    );
  await s.client().screenshot(path.join(s.output, 'e08-merged-history.png'));
  await writeFile(
    path.join(s.output, 'e08-queue-history.json'),
    JSON.stringify(
      {
        transitions,
        stageHistory: running.snapshot.stageHistory,
        calibration: queueSpan.calibration,
        workflowDefinitionsAvailable: options.workflowDefinitions,
        definitionBlob: definition?.blobSha ?? null,
        definitionSource: definition?.commitSha ?? null,
      },
      null,
      2
    )
  );
  return [
    'E08/E09 history: actual raw ready/queued/merge-group/cancelled/ejected/requeued/merged transitions, exact provider queue commit and attempts, retained cancelled interval, same-repo stack with native parent-link activation and fork exclusion; an unobserved queue predecessor yields no inferred merge forecast',
    options.workflowDefinitions
      ? 'CLI queue history: pinned comparable successful workflow history drives nonzero original replay calibration and the native graph'
      : 'Device queue history: actual run/job metadata remains visible without private workflow definitions, dependency edges or fabricated replay calibration',
  ];
}

export async function qualifyHeadTransition(s: NativeScenario): Promise<string[]> {
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  await s.phase('head-running', { headRunStartedAt: startedAt });
  await refresh(s);
  await s.click(`${row(3)}?.querySelector('.gutter .title')`);
  await s
    .client()
    .waitFor(
      `${panel(3)}?.innerText.includes('TEST Prior head checks') && ${panel(3)}.innerText.includes('running now')`,
      'actual prior-head running interval before push'
    );
  const before = await readBoard(s, 'prior-head-running');
  const prior = before.pullRequests
    .find((pull) => pull.number === 3)
    ?.ci?.runs.find((run) => run.id === 60);
  assert(prior && prior.attempt === 1 && prior.status === 'in_progress');
  const cancelledAt = new Date(Date.now()).toISOString();
  assert(Date.parse(cancelledAt) >= Date.parse(before.generatedAt));
  await s.phase('pushed', { headPushedAt: cancelledAt, headCancelledAt: cancelledAt });
  const auditStart = (await s.audit()).length;
  await refresh(
    s,
    `${panel(3)}?.innerText.includes('TEST New head checks') && ${panel(3)}.innerText.includes('cancelled')`
  );
  const after = await readBoard(s, 'head-push-reconciliation');
  const current = after.pullRequests.find((pull) => pull.number === 3);
  assert(current && current.headSha === 'c'.repeat(40));
  assert.equal(current.ci?.runs[0]?.id, 61, 'Push reused the previous provider run identity');
  assert.equal(current.ci.runs[0]?.attempt, 1);
  const snapshot = projectRepositoryBoardToInflight(after);
  const projected = snapshot.prs.find((pull) => pull.number === 3)!;
  const historical = projected.spans.find(
    (span) => span.current === false && span.label === 'TEST Prior head checks'
  );
  assert(
    historical && historical.outcome === 'cancelled' && historical.end === cancelledAt,
    'Old running execution did not reconcile its actual cancellation after head changed'
  );
  assert(
    projected.spans.some(
      (span) =>
        span.current === true && span.outcome === 'queued' && span.label === 'TEST New head checks'
    )
  );
  assert(
    !projected.needsYou.includes('ready-to-merge'),
    'Old head history made the new queued head ready'
  );
  const reads = (await s.audit()).slice(auditStart).filter(isRecord);
  assert(
    reads.some((event) => event.path === '/repos/test/fixture/actions/runs/60/attempts/1'),
    'Native reader did not reconcile the exact known prior attempt'
  );
  assert(
    reads.some((event) => event.path === '/repos/test/fixture/actions/runs/60/attempts/1/jobs')
  );
  await s.client().screenshot(path.join(s.output, 'e06-old-head-cancelled.png'));
  await writeFile(
    path.join(s.output, 'e06-head-transition.json'),
    JSON.stringify(
      {
        prior,
        cancelledAt,
        currentRuns: current.ci?.runs,
        history: current.ci?.history,
        renderedSpans: projected.spans,
        readiness: projected.needsYou,
      },
      null,
      2
    )
  );
  return [
    'E06: distinct provider run/attempt/head after push; exact previously observed running execution reconciles its actual cancelled completion into history/current:false while the new head stays current:true queued and not ready',
  ];
}
