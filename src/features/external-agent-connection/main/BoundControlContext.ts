import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { BOUND_CONTROL_CONTEXT_HEADER, MCP_BRIDGE_TOKEN_HEADER } from '../contracts';

import type { AppConnectionContext } from '../contracts';

export class AppContextMismatchError extends Error {
  readonly code = 'APP_CONTEXT_MISMATCH';
  readonly statusCode = 409;
  constructor() {
    super('APP_CONTEXT_MISMATCH: Refresh app connection info before retrying.');
  }
}

function matches(context: AppConnectionContext, expected: unknown): boolean {
  if (!expected || typeof expected !== 'object') return false;
  const value = expected as Record<string, unknown>;
  return (
    value.appInstanceId === context.appInstanceId &&
    value.dataRootFingerprint === context.dataRootFingerprint &&
    value.connectionGeneration === context.connectionGeneration
  );
}

/** Orders bound requests against root updates; it does not own transport lifecycle. */
export class BoundControlContext {
  private generation = 1;
  private rootFingerprint: string;
  private admissionOpen = true;
  private inFlight = 0;
  private drained: (() => void) | null = null;
  private mcpBridge: {
    token: string;
    registration: string;
    context: AppConnectionContext;
    isOwnerCurrent(): boolean;
  } | null = null;

  constructor(
    private readonly appInstanceId: string,
    root: string
  ) {
    this.rootFingerprint = createHash('sha256').update(root).digest('hex');
  }

  snapshot(): AppConnectionContext {
    return Object.freeze({
      appInstanceId: this.appInstanceId,
      dataRootFingerprint: this.rootFingerprint,
      connectionGeneration: this.generation,
    });
  }

  assertExpected(expected: unknown): void {
    if (!this.admissionOpen || !matches(this.snapshot(), expected)) {
      throw new AppContextMismatchError();
    }
  }

  admit(expected: unknown): () => void {
    this.assertExpected(expected);
    this.inFlight++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight--;
      if (this.inFlight === 0) {
        this.drained?.();
        this.drained = null;
      }
    };
  }

  async closeAdmission(): Promise<void> {
    this.admissionOpen = false;
    this.mcpBridge = null;
    this.generation++;
    if (this.inFlight > 0) {
      await new Promise<void>((resolve) => {
        const previous = this.drained;
        this.drained = () => {
          previous?.();
          resolve();
        };
      });
    }
  }

  rebind(root: string): void {
    if (this.inFlight !== 0)
      throw new Error('Cannot rebind while admitted control requests remain');
    this.rootFingerprint = createHash('sha256').update(root).digest('hex');
    this.admissionOpen = true;
  }

  transportReplaced(): void {
    this.mcpBridge = null;
    this.generation++;
  }

  get isOpen(): boolean {
    return this.admissionOpen;
  }

  /** Only the actual dedicated child receives this ephemeral bridge. */
  captureMcpBridge(
    registration: string,
    ownerCurrent: () => boolean = () => true
  ): { token: string; revoke(): void } {
    this.assertExpected(this.snapshot());
    const isOwnerCurrent = () => {
      try {
        return ownerCurrent() === true;
      } catch {
        return false;
      }
    };
    if (!isOwnerCurrent()) throw new AppContextMismatchError();
    const captured = {
      token: randomBytes(32).toString('base64url'),
      registration,
      context: this.snapshot(),
      isOwnerCurrent,
    };
    this.mcpBridge = captured;
    return {
      token: captured.token,
      revoke: () => {
        if (this.mcpBridge === captured) this.mcpBridge = null;
      },
    };
  }

  readMcpRegistration(expected: AppConnectionContext): string {
    this.assertExpected(expected);
    if (
      !this.mcpBridge ||
      !this.mcpBridge.isOwnerCurrent() ||
      !matches(this.mcpBridge.context, expected)
    )
      throw new AppContextMismatchError();
    return this.mcpBridge.registration;
  }

  async withMcpBridge<T>(
    headers: Record<string, string | string[] | undefined>,
    operation: (isCurrent: () => boolean) => Promise<T>
  ): Promise<T> {
    const captured = this.mcpBridge,
      token = headers[MCP_BRIDGE_TOKEN_HEADER];
    const raw = headers[BOUND_CONTROL_CONTEXT_HEADER];
    if (
      !captured ||
      typeof token !== 'string' ||
      !/^[\w-]{43}$/.test(token) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(captured.token)) ||
      typeof raw !== 'string' ||
      raw.length > 1024
    )
      throw Object.assign(new Error('Authenticated app connection required.'), { statusCode: 403 });
    let expected: unknown;
    try {
      expected = JSON.parse(raw);
    } catch {
      throw new AppContextMismatchError();
    }
    if (!captured.isOwnerCurrent() || !matches(captured.context, expected))
      throw new AppContextMismatchError();
    const release = this.admit(expected);
    const isCurrent = () =>
      this.admissionOpen &&
      this.mcpBridge === captured &&
      captured.isOwnerCurrent() &&
      matches(this.snapshot(), captured.context);
    try {
      const result = await operation(isCurrent);
      if (!isCurrent()) throw new AppContextMismatchError();
      return result;
    } finally {
      release();
    }
  }
}
