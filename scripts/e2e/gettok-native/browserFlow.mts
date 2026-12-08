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
    .getByRole('button', { name: 'Sign in to GetTok', exact: true })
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
    assert(
      connected.models.some(
        (model) =>
          model.id === fixture.modelId && model.groupId === fixture.groupId && model.available
      ),
      'Paid model must come from the native owner'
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
  const confirmedPaidLine = await poll(
    'both surfaces display the same complete native paid-period values',
    async () => {
      const snapshot = await nativeSnapshot(page);
      if (snapshot.phase !== 'connected' || snapshot.stale || snapshot.status?.freshness !== 'current')
        return false;
      const period = snapshot.status.windows.find((window) => window.kind === 'paid_period');
      if (!period || period.unlimited || period.remaining === null || period.limit === null)
        return false;
      const [label, detail, paidUntil] = await Promise.all([
        indicator.getAttribute('aria-label'),
        card.locator('p').first().textContent(),
        page.evaluate(
          (endsAt) =>
            new Intl.DateTimeFormat(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(new Date(endsAt)),
          period.endsAt
        ),
      ]);
      const paidLine = label?.split('\n').find((line) => line.startsWith('Paid period: '));
      const expectedLine = `Paid period: ${period.remaining} / ${period.limit} ${period.unit} · until ${paidUntil}`;
      return paidLine === expectedLine &&
        detail?.trim() === `${period.remaining} ${period.unit} remaining · paid until ${paidUntil}`
        ? expectedLine
        : false;
    }
  );
  await indicator.focus();
  await page.getByRole('tooltip').waitFor();
  assert(
    (await page.getByRole('tooltip').textContent())?.split('\n').includes(confirmedPaidLine),
    'Keyboard focus exposes the same complete paid window and end date'
  );
  await page.screenshot({
    path: path.join(desktop.dirs.evidence, 'shared-status-keyboard-tooltip.png'),
    fullPage: true,
  });
  await page.keyboard.press('Escape');
}
