/** TEST-only fixed markers; no product data, identifiers, or error messages. */
type Phase = 'install-start' | 'install-ok' | 'invalidate-start' | 'invalidate-ok' |
  'provider-refresh-start' | 'provider-refresh-ok' | 'install-finally' |
  'provider-invalidate-start' | 'provider-invalidate-ok' | 'provider-fetch-start' | 'provider-fetch-ok';
type TestGlobal = typeof globalThis & { __TEST_repairPhases?: Phase[] };
export function resetTestRepairPhases(): void {
  try { (globalThis as TestGlobal).__TEST_repairPhases = []; } catch { /* diagnostic only */ }
}
export function testRepairPhase(phase: Phase): void {
  try {
    const list = (globalThis as TestGlobal).__TEST_repairPhases;
    if (Array.isArray(list) && list.length < 40) list.push(phase);
  } catch { /* diagnostic only */ }
}
