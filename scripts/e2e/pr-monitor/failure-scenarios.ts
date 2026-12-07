import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';

import { ENVIRONMENT, PRODUCTION_SHA } from './production-fixture.ts';
import {
  boardRoot,
  ensureInspectorOpen,
  hostButton,
  projectSection,
  readBoard,
  refresh,
} from './scenario.ts';
import { isRecord, pause, VisualBoard } from './visual-driver.ts';

import type { NativeScenario } from './scenario.ts';

const loginCode = 'document.querySelector(\'[aria-label="GitHub verification code"]\')';
const selectedTimeline = 'document.querySelector(\'[aria-label="Timeline for pull request #3"]\')';

async function exchanges(s: NativeScenario) {
  return (await s.audit())
    .filter(isRecord)
    .filter(
      (event) =>
        event.provider === 'oauth' &&
        event.path === '/login/oauth/access_token' &&
        typeof event.oauthResult === 'string' &&
        typeof event.at === 'number'
    );
}

async function waitExchange(s: NativeScenario, outcome: string, after: number) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const match = (await exchanges(s)).slice(after).find((event) => event.oauthResult === outcome);
    if (match) return match;
    await pause(100);
  }
  throw new Error('Native Device Flow did not observe ' + outcome);
}

/** Real renderer cancellation and issuer backoff, keeping the normal native timers. */
export async function qualifyDeviceLogin(s: NativeScenario): Promise<string[]> {
  await s.click(hostButton('Sign in to GitHub'));
  await s.client().waitFor(`${loginCode}?.textContent==='TEST-CODE'`, 'first real device code');
  const pending = await waitExchange(s, 'authorization_pending', 0);
  await s.click(hostButton('Cancel sign-in'));
  await s
    .client()
    .waitFor(
      `!${loginCode}&&(${hostButton('Sign in to GitHub')})?.disabled===false`,
      'native sign-in cancellation'
    );
  const cancelledCount = (await exchanges(s)).length;
  // Make the retired issuer code approvable, then pass the next original 5s poll.
  // The cancelled renderer/main attempt must neither poll nor acquire consent.
  await s.phase('queued', { oauthApproved: true, oauthSlowDown: false });
  await pause(5500);
  assert.equal(
    (await exchanges(s)).length,
    cancelledCount,
    'Cancelled sign-in kept polling the issuer'
  );
  assert.equal(await s.client().evaluate(`Boolean(${boardRoot()})`), false);
  const denied = await s
    .client()
    .evaluate(`window.electronAPI.prMonitor.list(${JSON.stringify(s.request)})`);
  assert(
    isRecord(denied) && isRecord(denied.error) && denied.error.kind === 'consent_required',
    'Cancelled attempt granted repository access'
  );
  await s.client().screenshot(path.join(s.output, 'e03-cancelled-sign-in.png'));

  await s.phase('queued', { oauthApproved: false, oauthSlowDown: true });
  await s.click(hostButton('Sign in to GitHub'));
  await s
    .client()
    .waitFor(`${loginCode}?.textContent==='TEST-CODE'`, 'replacement real device code');
  const slow = await waitExchange(s, 'slow_down', cancelledCount);
  await s.phase('queued', { oauthApproved: true, oauthSlowDown: false });
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.innerText.includes('TEST deterministic pull request')`,
      'replacement sign-in succeeds after issuer backoff'
    );
  const connected = await waitExchange(s, 'connected', cancelledCount);
  assert(typeof connected.at === 'number' && typeof slow.at === 'number');
  assert(
    connected.at - slow.at >= 10_000,
    'Native Device Flow bypassed the issuer slow_down interval'
  );
  const events = await exchanges(s);
  assert.equal(
    events.filter((event) => event.oauthResult === 'connected').length,
    1,
    'Retired and current attempts both acquired credentials'
  );
  await writeFile(
    path.join(s.output, 'e03-device-login.json'),
    JSON.stringify(
      {
        pending,
        cancelledPollCount: cancelledCount,
        noLatePollOrConsent: true,
        slowDown: slow,
        connected,
        actualBackoffMs: connected.at - slow.at,
      },
      null,
      2
    )
  );
  return [
    'E03: actual native pending response, UI cancel and no issuer poll/consent after the next deadline; replacement device attempt honors HTTP 400 slow_down for at least 10s before one successful connection',
  ];
}

/** Failure of an optional health source must not erase independent PR/registry evidence. */
export async function qualifyHealthFailures(s: NativeScenario, panel: string): Promise<string[]> {
  const observations = [];
  for (const response of ['unhealthy', 'unavailable'] as const) {
    await s.phase('production', { healthResponse: response });
    const state = response === 'unhealthy' ? 'unhealthy' : 'unknown';
    await refresh(
      s,
      `${panel}?.innerText.includes(${JSON.stringify(ENVIRONMENT + ' · ' + state)})&&!${panel}.innerText.includes('observed live')`
    );
    const source = await readBoard(s, 'health-' + response);
    assert(
      source.production?.health && source.production.registry?.candidate,
      'Optional health failure discarded independent configured evidence'
    );
    assert.equal(source.production.health.healthy, response === 'unhealthy' ? false : null);
    assert.equal(source.production.health.commit, response === 'unhealthy' ? PRODUCTION_SHA : null);
    const projectedImages =
      projectRepositoryBoardToInflight(source).registry.builds[PRODUCTION_SHA];
    assert(
      projectedImages && projectedImages.length === 2,
      'Health failure discarded one of the independent image builds'
    );
    assert(
      projectedImages.every((image) => image.live === false),
      'Registry tags falsely established a live image without healthy evidence'
    );
    assert(source.pullRequests.some((pull) => pull.number === 4 && pull.state === 'merged'));
    assert.equal(
      await s.client().evaluate(`Boolean(${boardRoot()}?.querySelector('[data-pr="3"]'))`),
      true,
      'Optional source failure blanked the PR inventory'
    );
    assert.equal(
      await s
        .client()
        .evaluate(`(${projectSection()}).innerText.includes('TEST_SECRET_PROVIDER_PAYLOAD')`),
      false
    );
    observations.push({
      response,
      health: source.production.health,
      registryAvailable: true,
      mergedPrRetained: true,
    });
    await s.client().screenshot(path.join(s.output, 'e14-health-' + response + '.png'));
  }
  await s.phase('production', { healthResponse: 'healthy' });
  await refresh(s, `${panel}?.innerText.includes('observed live')`);
  await writeFile(
    path.join(s.output, 'e14-health-failures.json'),
    JSON.stringify(
      {
        observations,
        recovery:
          'a new healthy observation restores observed-live after the two distinct failure states',
      },
      null,
      2
    )
  );
  return [
    'E14: selected target reports unhealthy then HTTP500/unknown; native board withdraws observed-live while keeping independent PR and registry evidence, redacts provider diagnostics, and recovers on a new healthy observation',
  ];
}

/** Unknown read authority masks private snapshots until a successful fresh read. */
export async function qualifyOfflineRecovery(s: NativeScenario): Promise<string[]> {
  await s
    .client()
    .waitFor(
      `Boolean(${boardRoot()})&&Boolean(${selectedTimeline})`,
      'authorized board and selected detail before outage'
    );
  await s.phase('passed', { delayOpenInventory: true });
  const visual = new VisualBoard(s.client(), boardRoot());
  const progressStart = (await s.audit()).length;
  await visual.click(visual.button('Refresh'));
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector('.refresh-tip .tip-title')?.textContent==='Refreshing from GitHub'&&${boardRoot()}?.querySelector('.refresh-step.s-running .refresh-name')?.textContent==='Read repository board'`,
      'actual native refresh exposes the running provider step'
    );
  const runningProgress = await s
    .client()
    .evaluate(`${boardRoot()}?.querySelector('.refresh-tip')?.innerText`);
  assert(
    typeof runningProgress === 'string' && runningProgress.includes('Resolve repository and access')
  );
  await s.client().screenshot(path.join(s.output, 'e15-refresh-progress.png'));
  await s
    .client()
    .waitFor(
      `Boolean(${visual.button('Refresh')})&&(${hostButton('Refresh')})?.disabled===false`,
      'held provider inventory completes the native refresh',
      90_000
    );
  await s.phase('passed', { delayOpenInventory: false });
  await visual.point(visual.button('Refresh'), 'hover');
  const completedProgress = await visual.tooltipWitness('.tb-controls button[aria-describedby]');
  assert(
    completedProgress.text.includes('Last refresh') &&
      completedProgress.text.includes('PRs observed')
  );
  assert.equal(
    await s
      .client()
      .evaluate(
        `${boardRoot()}?.querySelectorAll('.refresh-step.s-running,.refresh-step.s-failed').length`
      ),
    0
  );
  assert(
    (await s.audit())
      .slice(progressStart)
      .some((event) => isRecord(event) && event.delayed === true),
    'Running feedback never reached its held raw provider boundary'
  );
  await visual.neutralPointer();
  const before = (await s.audit()).length;
  await s.phase('offline');
  await s.click(hostButton('Refresh'));
  await s
    .client()
    .waitFor(
      `Boolean((${projectSection()})?.querySelector('[role="alert"]')?.textContent)&&(${hostButton('Refresh')})?.disabled===false&&!${boardRoot()}&&!${selectedTimeline}`,
      'failed native read masks unverified private observations'
    );
  assert.equal(
    await s.client().evaluate(`Boolean(${hostButton('Connect GitHub')})`),
    false,
    'Transient outage lost the connection intent'
  );
  assert.equal(await s.client().evaluate(`Boolean(${hostButton('Disconnect')})`), true);
  const offlineText = await s.client().evaluate(`(${projectSection()}).innerText`);
  assert(
    typeof offlineText === 'string' &&
      !offlineText.includes('TEST provider detail') &&
      !offlineText.includes('TEST_PRIVATE') &&
      !offlineText.includes('TEST_SECRET')
  );
  await s.client().screenshot(path.join(s.output, 'e15-offline-masked.png'));
  const failedCalls = (await s.audit()).slice(before);
  assert(
    failedCalls.some((event) => isRecord(event) && event.phase === 'offline'),
    'Outage did not reach the native source boundary'
  );
  const recoveryStart = (await s.audit()).length;
  await s.phase('passed');
  await refresh(s, `${boardRoot()}?.innerText.includes('TEST deterministic pull request')`);
  await ensureInspectorOpen(s);
  await s.client().waitFor(selectedTimeline, 'selected timeline restored after outage recovery');
  const recoveryCalls = (await s.audit()).slice(recoveryStart);
  assert(
    recoveryCalls.some(
      (event) => isRecord(event) && event.operation === 'RepositoryBoardInventory'
    ),
    'Recovery reused the unverified cached board without inventory revalidation'
  );
  assert(
    recoveryCalls.some(
      (event) => isRecord(event) && event.operation === 'RepositoryBoardPullRequestDetails'
    ),
    'Recovery omitted the actual provider detail read'
  );
  assert.equal(
    await s.client().evaluate(`Boolean((${projectSection()})?.querySelector('[role="alert"]'))`),
    false,
    'Recovered board retained the outage error'
  );
  await s.client().screenshot(path.join(s.output, 'e15-recovered.png'));
  await writeFile(
    path.join(s.output, 'e15-offline-recovery.json'),
    JSON.stringify(
      {
        before,
        runningProgress,
        completedProgress: completedProgress.text,
        refreshErrorAdaptation:
          'An unverified provider failure unmounts the private board/tooltip and shows the existing safe host alert; it must not retain private observations just to display a tooltip.',
        failedSourceCalls: failedCalls.length,
        authoritySafeMasking: true,
        connectionIntentRetained: true,
        recoverySourceCalls: recoveryCalls.length,
        inventoryAndDetailsRevalidated: true,
        selectedTimelineRestored: true,
      },
      null,
      2
    )
  );
  return [
    'E15: actual provider outage masks unverified private board/detail without dropping connection intent; explicit recovery revalidates inventory/details, restores the selected timeline and clears the error',
  ];
}
