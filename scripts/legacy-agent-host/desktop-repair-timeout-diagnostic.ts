import type { Cdp } from '../e2e/release-updater/cdp.mts';

/** TEST only: one read after the original UI failure; never retry or delay cleanup beyond this budget. */
export async function observeRepairTimeout(app: { cdp: Cdp; assertCurrent(): void }): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    app.assertCurrent();
    const read = app.cdp.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
      'Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const state = window.__agentTeamsDevStore?.getState();
        const s = state?.openCodeRuntimeStatus;
        const d = await window.__TEST_retainedApi.openCodeRuntime.getStatus();
        const choice = v => ['idle','checking','downloading','installing','ready','failed'].includes(v) ? v : null;
        const version = v => typeof v === 'string' && /^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$/.test(v) ? v : null;
        const present = v => typeof v === 'string' && v.length > 0;
        return {
          store: { state: choice(s?.state), loading: typeof state?.openCodeRuntimeStatusLoading === 'boolean' ? state.openCodeRuntimeStatusLoading : null,
            compatibleV2Version: version(s?.compatibleV2Version) },
          direct: { state: choice(d?.state), compatibleV2Version: version(d?.compatibleV2Version) },
          identity: { storeRevisionPresent: present(s?.sourceRevision), directRevisionPresent: present(d?.sourceRevision),
            sameRevision: present(s?.sourceRevision) && s.sourceRevision === d?.sourceRevision,
            sameVersion: present(s?.version) && s.version === d?.version,
            sameEngineVersion: present(s?.engineVersion) && s.engineVersion === d?.engineVersion,
            sameSupport: present(s?.v2Support) && s.v2Support === d?.v2Support }
        };
      })()` },
    );
    const result = await Promise.race([
      read,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5_000); }),
    ]);
    app.assertCurrent();
    return result && !result.exceptionDetails && result.result?.value
      ? result.result.value : { unavailable: true };
  } catch {
    return { unavailable: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** TEST only: one bounded post-failure snapshot of fixed phase names and store flags. */
export async function observeRepairPhases(app: { cdp: Cdp; assertCurrent(): void }): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    app.assertCurrent();
    const read = app.cdp.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
      'Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const allowed = ['install-start','install-ok','invalidate-start','invalidate-ok',
          'provider-refresh-start','provider-refresh-ok','install-finally','provider-invalidate-start',
          'provider-invalidate-ok','provider-fetch-start','provider-fetch-ok'];
        const values = Array.isArray(globalThis.__TEST_repairPhases) ? globalThis.__TEST_repairPhases : [];
        const state = window.__agentTeamsDevStore?.getState();
        const s = state?.openCodeRuntimeStatus;
        return { phases: values.slice(0,40).filter(v => allowed.includes(v)),
          loading: typeof state?.openCodeRuntimeStatusLoading === 'boolean' ? state.openCodeRuntimeStatusLoading : null,
          ready: s?.state === 'ready', revisionPresent: typeof s?.sourceRevision === 'string' && s.sourceRevision.length > 0,
          compatiblePresent: typeof s?.compatibleV2Version === 'string' && s.compatibleV2Version.length > 0 };
      })()` },
    );
    const result = await Promise.race([read, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5_000); })]);
    app.assertCurrent();
    return result && !result.exceptionDetails && result.result?.value ? result.result.value : { unavailable: true };
  } catch { return { unavailable: true }; }
  finally { if (timer) clearTimeout(timer); }
}
