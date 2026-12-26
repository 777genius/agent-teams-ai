import { describe, expect, it } from 'vitest';

import {
  hostDiagnosticProgress,
  nativeDiagnosticProgress,
  type PreflightEvent,
} from '../../scripts/e2e/anthropic-compatible-status/packaged-default-preflight';

import type { GatewayRequest } from '../../scripts/e2e/anthropic-compatible-status/default-model-gateway';

describe('packaged Host model qualification at the owned gateway', () => {
  const model = 'TEST-selected-model';
  const request = (overrides: Partial<GatewayRequest> = {}): GatewayRequest => ({
    id: 1, at: '2026-12-10T00:00:00Z', method: 'POST', path: '/v1/messages',
    model, authorized: true, allowed: true, completed: true, ...overrides,
  });
  it('requires a fresh completed selected-model request after the UI action', () => {
    const requests = [request(), request({ id: 2, completed: false })];
    expect(hostDiagnosticProgress(requests, 1, 'fresh-diagnostic', model).ready).toBe(false);
    requests[1]!.completed = true;
    expect(hostDiagnosticProgress(requests, 1, 'fresh-diagnostic', model).ready).toBe(true);
  });
  it('does not promote a catalog read, another model or an earlier request to a fresh probe', () => {
    for (const row of [request(), request({ method: 'GET', path: '/v1/models', model: undefined }),
      request({ model: 'TEST-other-model' })]) {
      const requests = row.model === model ? [row] : [request(), row];
      expect(hostDiagnosticProgress(requests, 1, 'fresh-diagnostic', model).ready).toBe(false);
    }
    expect(hostDiagnosticProgress([], 0, 'quiet-drain', model).ready).toBe(false);
    expect(hostDiagnosticProgress([request()], 1, 'quiet-drain', model).ready).toBe(true);
  });
  it('retains failure and outstanding work instead of qualifying a later successful request', () => {
    for (const rejected of [request({ authorized: false }), request({ allowed: false })]) {
      const progress = hostDiagnosticProgress([rejected, request({ id: 2 })], 1, 'fresh-diagnostic', model);
      expect(progress.allSucceeded).toBe(false);
      expect(progress.ready).toBe(false);
    }
    expect(hostDiagnosticProgress([request({ completed: false }), request({ id: 2 })], 1,
      'fresh-diagnostic', model).ready).toBe(false);
  });
});

const start = (): PreflightEvent => ({
  at: '2026-10-20T00:00:00Z',
  event: 'provider_one_shot_diagnostic_start',
});
const complete = (ok = true): PreflightEvent => ({
  at: '2026-10-20T00:00:01Z',
  event: 'provider_one_shot_diagnostic_complete',
  ok,
});

describe('packaged native diagnostic evidence', () => {
  it('drains an existing successful pair without claiming a new revalidation', () => {
    const events = [start(), complete()];
    expect(nativeDiagnosticProgress(events, events.length, 'quiet-drain').ready).toBe(true);
    expect(nativeDiagnosticProgress(events, events.length, 'fresh-diagnostic').ready).toBe(false);
  });

  it('requires an initial diagnostic even for a quiet drain', () => {
    expect(nativeDiagnosticProgress([], 0, 'quiet-drain').ready).toBe(false);
  });

  it('does not accept an earlier invocation completing after the action as a new pair', () => {
    expect(nativeDiagnosticProgress([start(), complete()], 1, 'fresh-diagnostic').ready).toBe(
      false
    );
  });

  it('does not accept unrelated new events as a fresh native diagnostic', () => {
    const events = [start(), complete(), { at: '', event: 'provider_status_complete' }];
    expect(nativeDiagnosticProgress(events, 2, 'fresh-diagnostic').ready).toBe(false);
  });

  it('waits for the action-triggered invocation to complete', () => {
    expect(
      nativeDiagnosticProgress([start(), complete(), start()], 2, 'fresh-diagnostic').ready
    ).toBe(false);
  });

  it('accepts a completed successful pair that started after the action baseline', () => {
    const progress = nativeDiagnosticProgress(
      [start(), complete(), start(), complete()],
      2,
      'fresh-diagnostic'
    );
    expect(progress.ready).toBe(true);
    expect(progress.freshStartCount).toBe(1);
    expect(progress.freshCompleteCount).toBe(1);
  });

  it.each([
    [start(), complete(), start(), complete()],
    [start(), start(), complete(), complete()],
  ])('accepts a fresh pair while an earlier diagnostic drains across the baseline', (...events) => {
    const progress = nativeDiagnosticProgress(events, 1, 'fresh-diagnostic');
    expect(progress.ready).toBe(true);
    expect(progress.freshStartCount).toBe(1);
    expect(progress.freshCompleteCount).toBe(2);
  });

  it.each(['quiet-drain', 'fresh-diagnostic'] as const)(
    'rejects completion-first streams even when total counts balance during %s',
    (requirement) => {
      expect(nativeDiagnosticProgress([complete(), start()], 0, requirement).ready).toBe(false);
    }
  );

  it.each(['quiet-drain', 'fresh-diagnostic'] as const)(
    'rejects an extra completion followed by a new start during %s',
    (requirement) => {
      expect(
        nativeDiagnosticProgress([start(), complete(), complete(), start()], 2, requirement).ready
      ).toBe(false);
    }
  );

  it.each(['quiet-drain', 'fresh-diagnostic'] as const)(
    'rejects a completion without explicit success during %s',
    (requirement) => {
      const progress = nativeDiagnosticProgress(
        [start(), { ...complete(), ok: undefined }],
        0,
        requirement
      );
      expect(progress.allSucceeded).toBe(false);
      expect(progress.ready).toBe(false);
    }
  );

  it.each(['quiet-drain', 'fresh-diagnostic'] as const)(
    'never hides an earlier failed diagnostic during %s',
    (requirement) => {
      const progress = nativeDiagnosticProgress(
        [start(), complete(false), start(), complete()],
        2,
        requirement
      );
      expect(progress.allSucceeded).toBe(false);
      expect(progress.ready).toBe(false);
    }
  );

  it('rejects a failed action-triggered completion', () => {
    const progress = nativeDiagnosticProgress(
      [start(), complete(), start(), complete(false)],
      2,
      'fresh-diagnostic'
    );
    expect(progress.allSucceeded).toBe(false);
    expect(progress.ready).toBe(false);
  });
});
