export type HostRuntimeReadOperation =
  | 'catalog'
  | 'team.launch.read'
  | 'runtime.read'
  | 'team.launch.configuration.read'
  | 'other';

export interface HostRuntimeReadTimingRecord {
  ordinal: number;
  operation: HostRuntimeReadOperation;
  startElapsedMs: number | null;
  endElapsedMs: number | null;
  result: 'pending' | 'success' | 'rejected';
}

export interface HostRuntimeReadTimingSnapshot {
  installed: { getConnections: boolean; invoke: boolean };
  records: HostRuntimeReadTimingRecord[];
  overflow: number;
  inFlight: number;
  maxActive: number;
  incomplete: boolean;
  clockUnavailable: boolean;
}

export interface HostRuntimeReadTimingObserver {
  stop(): HostRuntimeReadTimingSnapshot;
}

/**
 * Serialized directly into the renderer; every runtime dependency stays inside this function.
 * This observes the shared backend window, including UI reads. A fulfilled call is not E2E proof.
 */
export function installHostRuntimeReadTiming(backend: unknown): HostRuntimeReadTimingObserver {
  const records: HostRuntimeReadTimingRecord[] = [];
  const restores: (() => void)[] = [];
  const installed = { getConnections: false, invoke: false };
  let active = true;
  let ordinal = 0;
  let overflow = 0;
  let inFlight = 0;
  let maxActive = 0;
  let incomplete = false;
  let clockUnavailable = false;
  let lastElapsed = 0;
  const clock = (): number | null => {
    try {
      const value = performance.now();
      if (Number.isFinite(value)) return value;
    } catch { /* The clock is optional diagnostic evidence. */ }
    clockUnavailable = true;
    return null;
  };
  const origin = clock();
  const elapsed = (): number | null => {
    const now = clock();
    if (now === null || origin === null) return null;
    const value = now - origin;
    if (!Number.isFinite(value)) { clockUnavailable = true; return null; }
    lastElapsed = Math.max(lastElapsed, 0, value);
    return lastElapsed;
  };
  const operation = (key: 'getConnections' | 'invoke', args: unknown[]): HostRuntimeReadOperation => {
    if (key === 'getConnections') return 'catalog';
    try {
      const request = args[0];
      if (request === null || typeof request !== 'object') return 'other';
      const value: unknown = Object.getOwnPropertyDescriptor(request, 'operation')?.value;
      if (value === 'team.launch.read' || value === 'runtime.read' ||
          value === 'team.launch.configuration.read') return value;
    } catch { incomplete = true; }
    return 'other';
  };
  const observePromise = (value: object, finish: (result: 'success' | 'rejected') => void): void => {
    // Invocation can throw synchronously for an incompatible receiver or a failing species getter;
    // the caller handles that separately from this diagnostic child Promise's rejection.
    void Promise.prototype.then.call(value,
      () => finish('success'), () => finish('rejected')).catch(() => {
      if (active) incomplete = true;
    });
  };
  for (const key of ['getConnections', 'invoke'] as const) {
    try {
      if (backend === null || (typeof backend !== 'object' && typeof backend !== 'function')) break;
      const descriptor = Object.getOwnPropertyDescriptor(backend, key);
      if (!descriptor?.writable || typeof descriptor.value !== 'function') continue;
      const original = descriptor.value as (...args: unknown[]) => unknown;
      const wrapper = function (this: unknown, ...args: unknown[]): unknown {
        if (!active) return Reflect.apply(original, this, args);
        let record: HostRuntimeReadTimingRecord | undefined;
        let tracked = false;
        let settled = false;
        try {
          tracked = true;
          inFlight++;
          maxActive = Math.max(maxActive, inFlight);
          ordinal++;
          if (records.length < 128) {
            record = { ordinal, operation: operation(key, args), startElapsedMs: elapsed(),
              endElapsedMs: null, result: 'pending' };
            records.push(record);
          } else overflow++;
        } catch { incomplete = true; }
        const finish = (result: 'success' | 'rejected') => {
          if (!active || !tracked || settled) return;
          settled = true;
          try {
            inFlight = Math.max(0, inFlight - 1);
            if (record) { record.result = result; record.endElapsedMs = elapsed(); }
          } catch { incomplete = true; }
        };
        let value: unknown;
        try { value = Reflect.apply(original, this, args); }
        catch (error) { finish('rejected'); throw error; }
        try {
          if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
            // The intrinsic observes actual Promises, including another realm's Promise, without
            // reading a result's .then getter. The original Promise is always returned unchanged.
            try {
              observePromise(value, finish);
            } catch {
              incomplete = true;
              if (!(value instanceof Promise)) finish('success');
            }
          } else finish('success');
        } catch { incomplete = true; }
        return value;
      };
      // Keep the cleanup before installation so even a throwing target cannot lose its restorer.
      restores.push(() => {
        try {
          if (Object.getOwnPropertyDescriptor(backend, key)?.value === wrapper)
            Object.defineProperty(backend, key, descriptor);
        } catch { incomplete = true; }
      });
      Object.defineProperty(backend, key, { ...descriptor, value: wrapper });
      if (key === 'getConnections') installed.getConnections = true;
      else installed.invoke = true;
    } catch { incomplete = true; }
  }
  return {
    stop() {
      if (active) {
        active = false;
        for (const restore of restores) {
          try { restore(); } catch { incomplete = true; }
        }
        restores.length = 0;
      }
      const copied: HostRuntimeReadTimingRecord[] = [];
      try {
        for (const record of records) copied[copied.length] = { ...record };
      } catch { incomplete = true; }
      return { installed: { ...installed }, records: copied, overflow, inFlight, maxActive,
        incomplete, clockUnavailable };
    },
  };
}
