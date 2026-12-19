import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  nativeSnapshot,
  playwright,
  poll,
  type DesktopFixture,
  type NativeFixture,
  type Page,
} from './support.mts';

async function openedUrls(desktop: DesktopFixture): Promise<string[]> {
  const body = await readFile(desktop.openedFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return body
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string);
}
export async function openSubscriptionCard(page: Page): Promise<void> {
  const visibleCard = page.locator('[data-testid="gettok-subscription-card"]:visible');
  if (await visibleCard.count()) return;
  const indicator = page.locator('[data-testid="gettok-subscription-indicator"]');
  if (await indicator.count()) await indicator.click();
  else {
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.locator('[data-testid="settings-nav-providers"]').click();
  }
  await visibleCard.first().waitFor();
}
/** The only login path is the visible Desktop action, real browser form and consent button. */
export async function authorizeDesktop(
  desktop: DesktopFixture,
  fixture: NativeFixture
): Promise<void> {
  const page = desktop.page;
  await openSubscriptionCard(page);
  const previous = (await openedUrls(desktop)).length;
  await page
    .locator('[data-testid="gettok-subscription-card"]:visible')
    .first()
    .getByRole('button', { name: 'Sign in', exact: true })
    .click();
  const authUrl = await poll('actual system-browser authorization URL', async () => {
    const snapshot = await nativeSnapshot(page);
    assert(snapshot.phase !== 'unavailable', snapshot.message ?? 'GetTok is unavailable');
    const urls = await openedUrls(desktop);
    const value = urls.slice(previous).find((url) => new URL(url).pathname === '/native/authorize');
    if (snapshot.message && snapshot.phase !== 'authorizing') throw new Error(snapshot.message);
    return value;
  });
  assert.equal(new URL(authUrl).origin, fixture.origin);
  const browser = await playwright().chromium.launch({
    headless: true,
    ...(process.env.GETTOK_NATIVE_E2E_BROWSER
      ? { executablePath: process.env.GETTOK_NATIVE_E2E_BROWSER }
      : {}),
    ...(process.platform === 'linux' ? { args: ['--no-sandbox'] } : {}),
  });
  try {
    const context = await browser.newContext({ locale: 'en-US' });
    const portal = await context.newPage();
    await portal.goto(authUrl);
    await poll('ordinary GetTok login or consent page', async () => {
      if (await portal.locator('#email').isVisible()) return true;
      return portal.getByRole('button', { name: /^(Allow connection|允许连接)$/ }).isVisible();
    });
    if (await portal.locator('#email').isVisible()) {
      await portal.locator('#email').fill(fixture.email);
      await portal.locator('#password').fill(fixture.password);
      await portal.locator('form button[type="submit"]').click();
    }
    const approve = portal.getByRole('button', { name: /^(Allow connection|允许连接)$/ });
    await approve.waitFor({ timeout: 60_000 });
    assert(
      (await portal.locator('body').textContent())?.includes(fixture.email),
      'Consent must show the ordinary signed-in account'
    );
    await portal.screenshot({
      path: path.join(desktop.dirs.evidence, 'native-browser-consent.png'),
      fullPage: true,
    });
    await approve.click();
    const connected = await poll(
      'PKCE callback exchanged and current native subscription',
      async () => {
        const state = await nativeSnapshot(page);
        if (state.phase === 'connected' && state.status && !state.stale) return state;
        if (state.phase === 'reauth_required')
          throw new Error(state.message ?? 'Native sign-in needs recovery');
        return false;
      }
    );
    assert.equal(connected.accountId, fixture.userId);
    assert.equal(connected.status?.subscription?.id, fixture.subscriptionId);
    for (const profile of fixture.profiles) {
      const models = connected.models.filter(
        (model) =>
          model.id === fixture.modelId &&
          model.groupId === profile.groupId &&
          model.subscriptionId === fixture.subscriptionId
      );
      assert.equal(models.length, 1, 'Each profile must expose the same model exactly once');
      assert.equal(models[0].groupName, profile.groupName, 'Profile labels come from GetTok');
      assert(models[0].available, 'Both paid profiles must be available from the native owner');
    }
    assert.equal(
      connected.models[0]?.groupId,
      fixture.groupId,
      'The first catalog row must belong to the fixture default group'
    );
    assert.equal(new URL(portal.url()).hostname, '127.0.0.1');
    assert.equal(new URL(portal.url()).pathname, '/gettok/callback');
    await desktop.evidence('native-connected.json', {
      accountId: connected.accountId,
      subscription: connected.status?.subscription
        ? {
            id: connected.status.subscription.id,
            planId: connected.status.subscription.planId,
            planName: connected.status.subscription.planName,
            status: connected.status.subscription.status,
            startsAt: connected.status.subscription.startsAt,
            endsAt: connected.status.subscription.endsAt,
            renewalStatus: connected.status.subscription.renewalStatus,
          }
        : null,
      status: connected.status
        ? {
            observedAt: connected.status.observedAt,
            available: connected.status.available,
            freshness: connected.status.freshness,
            windows: connected.status.windows.map((window) => ({
              kind: window.kind,
              unit: window.unit,
              startsAt: window.startsAt,
              endsAt: window.endsAt,
              limit: window.limit,
              used: window.used,
              remaining: window.remaining,
              unlimited: window.unlimited,
            })),
          }
        : null,
      models: connected.models.map((model) => ({
        id: model.id,
        displayName: model.displayName,
        groupId: model.groupId,
        groupName: model.groupName,
        subscriptionId: model.subscriptionId,
        runtimeId: model.runtimeId,
        available: model.available,
      })),
    });
  } finally {
    await browser.close();
  }
}
export async function assertSharedStatus(desktop: DesktopFixture): Promise<void> {
  const page = desktop.page;
  await openSubscriptionCard(page);
  const indicator = page.locator('[data-testid="gettok-subscription-indicator"]');
  assert.equal(await indicator.count(), 1, 'Exactly one global subscription indicator');
  const card = page.locator('[data-testid="gettok-subscription-card"]:visible').first();
  const confirmCurrent = async (
    snapshot: Awaited<ReturnType<typeof nativeSnapshot>>,
    label: string,
    heading: string | null,
    tooltip?: string
  ): Promise<boolean> => {
    const confirmed = await nativeSnapshot(page);
    return (
      confirmed.sequence === snapshot.sequence &&
      confirmed.phase === 'connected' &&
      !confirmed.stale &&
      !confirmed.refreshing &&
      confirmed.status?.freshness === 'current' &&
      heading !== null &&
      !heading.endsWith(' · last known') &&
      !label.includes(' · last known status') &&
      !tooltip?.includes(' · last known status')
    );
  };
  const evidenceFor = (
    snapshot: Awaited<ReturnType<typeof nativeSnapshot>>,
    label: string | null,
    detail: string | null
  ) => {
    const period = snapshot.status?.windows.find((window) => window.kind === 'paid_period');
    return {
      sequence: snapshot.sequence,
      phase: snapshot.phase,
      stale: snapshot.stale,
      refreshing: snapshot.refreshing,
      message: snapshot.message,
      status: snapshot.status
        ? {
            observedAt: snapshot.status.observedAt,
            available: snapshot.status.available,
            reason: snapshot.status.reason,
            freshness: snapshot.status.freshness,
            paidPeriod: period
              ? {
                  startsAt: period.startsAt,
                  endsAt: period.endsAt,
                  limit: period.limit,
                  used: period.used,
                  remaining: period.remaining,
                  unit: period.unit,
                  unlimited: period.unlimited,
                }
              : null,
          }
        : null,
      indicatorLabel: label,
      cardDetail: detail?.trim() ?? null,
    };
  };
  const observe = async () => {
    const snapshot = await poll(
      'bounded native snapshot for shared status evidence',
      () => nativeSnapshot(page),
      5_000
    );
    const [label, detail] = await Promise.all([
      indicator.getAttribute('aria-label'),
      card.locator('[data-testid="gettok-subscription-detail"]').textContent(),
    ]);
    return evidenceFor(snapshot, label, detail);
  };
  try {
    // Refresh through the real UI action so the card and header share the latest
    // main-owned status after a completed paid-period mutation.
    const beforeRefresh = await poll(
      'pre-refresh native subscription snapshot',
      () => nativeSnapshot(page),
      5_000
    );
    await card
      .getByRole('button', { name: 'Refresh Agent Teams AI subscription', exact: true })
      .click();
    await poll('requested native subscription refresh completes', async () => {
      const snapshot = await nativeSnapshot(page);
      return (
        snapshot.sequence >= beforeRefresh.sequence + 3 &&
        snapshot.phase === 'connected' &&
        !snapshot.stale &&
        !snapshot.refreshing &&
        snapshot.status?.freshness === 'current'
      );
    });
    await poll(
      'both surfaces display the same complete current native paid-period values',
      async () => {
        const snapshot = await nativeSnapshot(page);
        const period = snapshot.status?.windows.find((window) => window.kind === 'paid_period');
        if (
          snapshot.phase !== 'connected' ||
          snapshot.stale ||
          snapshot.refreshing ||
          snapshot.status?.freshness !== 'current' ||
          !period ||
          period.unlimited ||
          period.remaining === null ||
          period.limit === null
        )
          return false;
        const [label, detail, paidUntil, heading] = await Promise.all([
          indicator.getAttribute('aria-label'),
          card.locator('[data-testid="gettok-subscription-detail"]').textContent(),
          page.evaluate(
            (endsAt) =>
              new Intl.DateTimeFormat(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(endsAt)),
            period.endsAt
          ),
          card.locator('[data-testid="gettok-subscription-headline"]').textContent(),
        ]);
        const paidLine = label?.split('\n').find((line) => line.startsWith('Paid period: '));
        const expectedLine = `Paid period: ${period.remaining} / ${period.limit} ${period.unit} · until ${paidUntil}`;
        if (
          paidLine !== expectedLine ||
          detail?.trim() !==
            `${period.remaining} ${period.unit} remaining · paid until ${paidUntil}`
        )
          return false;
        return (await confirmCurrent(snapshot, label!, heading)) ? expectedLine : false;
      }
    );
    await indicator.focus();
    await page.getByRole('tooltip').waitFor();
    const tooltipObservation = await poll(
      'keyboard tooltip and both surfaces match the current native paid-period snapshot',
      async () => {
        const snapshot = await nativeSnapshot(page);
        const period = snapshot.status?.windows.find((window) => window.kind === 'paid_period');
        if (
          snapshot.phase !== 'connected' ||
          snapshot.stale ||
          snapshot.refreshing ||
          snapshot.status?.freshness !== 'current' ||
          !period ||
          period.unlimited ||
          period.remaining === null ||
          period.limit === null
        )
          return false;
        const [label, detail, paidUntil, tooltip, heading] = await Promise.all([
          indicator.getAttribute('aria-label'),
          card.locator('[data-testid="gettok-subscription-detail"]').textContent(),
          page.evaluate(
            (endsAt) =>
              new Intl.DateTimeFormat(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(endsAt)),
            period.endsAt
          ),
          page.getByRole('tooltip').textContent(),
          card.locator('[data-testid="gettok-subscription-headline"]').textContent(),
        ]);
        const expectedLine = `Paid period: ${period.remaining} / ${period.limit} ${period.unit} · until ${paidUntil}`;
        const paidLine = label?.split('\n').find((line) => line.startsWith('Paid period: '));
        if (
          paidLine !== expectedLine ||
          detail?.trim() !==
            `${period.remaining} ${period.unit} remaining · paid until ${paidUntil}` ||
          !tooltip?.split('\n').includes(expectedLine)
        )
          return false;
        if (!(await confirmCurrent(snapshot, label!, heading, tooltip!))) return false;
        // Retain the exact main-process snapshot and surfaces that passed the
        // success predicate. A later background refresh must not replace evidence.
        return {
          paidLine: expectedLine,
          evidence: evidenceFor(snapshot, label, detail),
        };
      }
    );
    assert(
      tooltipObservation.paidLine.startsWith('Paid period: '),
      'Keyboard focus exposes the current complete paid window and end date'
    );
    await desktop.evidence('shared-status-confirmed.json', tooltipObservation.evidence);
    await page.screenshot({
      path: path.join(desktop.dirs.evidence, 'shared-status-keyboard-tooltip.png'),
      fullPage: true,
    });
    await page.keyboard.press('Escape');
  } catch (error) {
    try {
      const failureEvidence = await poll('shared status failure evidence', observe, 5_000).catch(
        () => ({ observed: false })
      );
      await desktop.evidence('shared-status-failure.json', failureEvidence);
    } catch {
      // Failure diagnostics are best effort; preserve the original assertion and cleanup path.
    }
    throw error;
  }
}
