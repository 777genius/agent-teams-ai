import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bounded } from './desktop-proof-bounds.ts';
import { fileDigest } from './desktop-backend-fixture.ts';
import { assertOwnedCdpListener } from './desktop-backend-observations.ts';
import { observeDesktopGroupLiveness } from './desktop-group-liveness.ts';
import { readRendererFailureSnapshot } from './desktop-team-ui-smoke.ts';
import type { DesktopCdpPort } from './desktop-captured-app.ts';
import type { DesktopDevCustody } from './desktop-dev-custody.ts';
type Evidence = Record<string, unknown>;
const object = (value: unknown): Evidence => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Evidence;
};
/** Retain the original bounded failure observations without changing cleanup authority. */
export async function captureDesktopRendererFailure(cdp: DesktopCdpPort, options: {
  group: number; root: string; screenshotName: string; evidence: Evidence; custody?: DesktopDevCustody;
}): Promise<void> {
  const { group, root, screenshotName, evidence } = options;
  try {
    options.custody?.assertLive();
    assertOwnedCdpListener(group);
    // An unanswered CDP command: which captured processes were busy (names and CPU only).
    if (String(evidence.failure).startsWith('CDP command timed out: '))
      evidence.failureLiveness = await bounded(observeDesktopGroupLiveness(group), 6000, 'group liveness');
    try {
      evidence.rendererFailureSnapshot = await bounded(readRendererFailureSnapshot(cdp), 4000, 'read renderer startup snapshot');
    } catch {
      evidence.rendererFailureSnapshot = { unavailable: true };
    }
    const screenshot = object(await bounded(
      cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }), 5000, 'failure screenshot'
    ));
    assert.equal(typeof screenshot.data, 'string');
    const screenshotPath = join(root, screenshotName);
    await writeFile(screenshotPath, Buffer.from(String(screenshot.data), 'base64'), { mode: 0o600 });
    evidence.failureScreenshot = { path: screenshotPath, sha256: await fileDigest(screenshotPath) };
  } catch (captureError) {
    evidence.failureScreenshotUnavailable = captureError instanceof Error ? captureError.message.slice(0, 1000) : 'unavailable';
  }
}

