import { managementValuesEqual } from '../management/identity.js';

/**
 * Preflight Create calls (START and read) may reuse the protected draft capture that the same Host incarnation
 * already prepared for the same preparation. The entry is only a locator for that exact capture:
 * a hit still requires the identical parsed input and Runtime templates, and the caller re-runs the
 * capture's own `assertCurrent()` (source material, Header and original templates) before using it.
 * A miss, expiry or any mismatch means the caller prepares a new capture exactly as before.
 */
export interface CachedCreateCapture {
  assertCurrent(): void;
}

interface Entry<T extends CachedCreateCapture> {
  input: unknown;
  templates: unknown;
  captured: T;
  storedAt: number;
}

export class CreateTeamCaptureCache<T extends CachedCreateCapture> {
  private readonly rows = new Map<string, Entry<T>>();

  constructor(
    private readonly options: { limit?: number; maxAgeMs?: number; now?: () => number } = {}
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  peek(preparationId: string, input: unknown, templates: unknown): T | undefined {
    const row = this.rows.get(preparationId);
    if (!row) return undefined;
    if (
      this.now() - row.storedAt > (this.options.maxAgeMs ?? 10 * 60_000) ||
      !managementValuesEqual(row.input, input) ||
      !managementValuesEqual(row.templates, templates)
    ) {
      this.rows.delete(preparationId);
      return undefined;
    }
    return row.captured;
  }

  put(preparationId: string, input: unknown, templates: unknown, captured: T): void {
    this.rows.delete(preparationId);
    this.rows.set(preparationId, {
      input: structuredClone(input),
      templates: structuredClone(templates),
      captured,
      storedAt: this.now(),
    });
    const limit = this.options.limit ?? 4;
    while (this.rows.size > limit) this.rows.delete(this.rows.keys().next().value!);
  }

  delete(preparationId: string): void {
    this.rows.delete(preparationId);
  }
}
