import { describe, expect, it } from 'vitest';

import {
  captureStartupMemorySnapshot,
  finishCurrentStartupStep,
  formatCurrentProcessMemorySnapshot,
  formatProcessMemorySnapshot,
  formatStartupMemorySnapshot,
  updateStartupTimeline,
} from '../../../src/main/utils/startupTelemetry';

describe('startupTelemetry', () => {
  it('captures only stable numeric memory fields', () => {
    const snapshot = captureStartupMemorySnapshot(() => ({
      rss: 128 * 1024 * 1024,
      heapTotal: 64 * 1024 * 1024,
      heapUsed: 32 * 1024 * 1024,
      external: 8 * 1024 * 1024,
      arrayBuffers: 4 * 1024 * 1024,
    }));

    expect(snapshot).toEqual({
      rssBytes: 134217728,
      heapUsedBytes: 33554432,
      heapTotalBytes: 67108864,
      externalBytes: 8388608,
      arrayBuffersBytes: 4194304,
    });
  });

  it('formats rss and heap values for startup logs', () => {
    expect(
      formatStartupMemorySnapshot({
        rssBytes: 128 * 1024 * 1024,
        heapUsedBytes: 32 * 1024 * 1024,
        heapTotalBytes: 64 * 1024 * 1024,
        externalBytes: 8 * 1024 * 1024,
        arrayBuffersBytes: 4 * 1024 * 1024,
      })
    ).toBe('rss=128.0MiB heap=32.0MiB/64.0MiB external=8.0MiB');
  });

  it('formats process memory values with pid and array buffer usage', () => {
    expect(
      formatProcessMemorySnapshot(
        {
          rssBytes: 128 * 1024 * 1024,
          heapUsedBytes: 32 * 1024 * 1024,
          heapTotalBytes: 64 * 1024 * 1024,
          externalBytes: 8 * 1024 * 1024,
          arrayBuffersBytes: 4 * 1024 * 1024,
        },
        1234
      )
    ).toBe('pid=1234 rss=128.0MiB heap=32.0MiB/64.0MiB external=8.0MiB arrayBuffers=4.0MiB');
  });

  it('formats the current process memory snapshot from an injected reader', () => {
    expect(
      formatCurrentProcessMemorySnapshot(
        () => ({
          rss: 256 * 1024 * 1024,
          heapTotal: 96 * 1024 * 1024,
          heapUsed: 48 * 1024 * 1024,
          external: 12 * 1024 * 1024,
          arrayBuffers: 6 * 1024 * 1024,
        }),
        4321
      )
    ).toBe('pid=4321 rss=256.0MiB heap=48.0MiB/96.0MiB external=12.0MiB arrayBuffers=6.0MiB');
  });
});

describe('startup timeline', () => {
  const memory = {
    rssBytes: 1,
    heapUsedBytes: 2,
    heapTotalBytes: 3,
    externalBytes: 4,
    arrayBuffersBytes: 0,
  };
  const status = { phase: 'boot' as const, message: 'Starting' };
  const initial = () => ({
    ...status,
    startedAt: 10,
    updatedAt: 10,
    memoryAtStart: memory,
  });

  it('preserves the original array on a non-timeline update', () => {
    const steps = [initial()];
    expect(updateStartupTimeline(steps, status, { ready: true }, 20, memory)).toBe(steps);
    expect(steps).toEqual([initial()]);
  });

  it('updates the existing step and closes it only when the next phase begins', () => {
    const steps = [initial()];
    expect(updateStartupTimeline(steps, status, { message: 'Loading' }, 15, memory)).toBe(steps);
    expect(steps[0]).toEqual({ ...initial(), message: 'Loading', updatedAt: 15 });
    expect(
      updateStartupTimeline(steps, status, { phase: 'services', message: 'Services' }, 20, memory)
    ).toBe(steps);
    expect(steps).toEqual([
      {
        ...initial(),
        message: 'Loading',
        updatedAt: 20,
        finishedAt: 20,
        durationMs: 10,
        memoryAtEnd: memory,
      },
      {
        phase: 'services',
        message: 'Services',
        startedAt: 20,
        updatedAt: 20,
        memoryAtStart: memory,
      },
    ]);
  });

  it('keeps the last 32 original steps after the existing bound is reached', () => {
    const steps = Array.from({ length: 32 }, (_, index) => ({
      ...initial(),
      message: String(index),
    }));
    const next = updateStartupTimeline(steps, status, { phase: 'services' }, 20, memory);
    expect(next).not.toBe(steps);
    expect(next).toHaveLength(32);
    expect(next[0]).toBe(steps[1]);
    expect(next[31]?.phase).toBe('services');
  });

  it('keeps the first terminal timestamp and tolerates an empty timeline', () => {
    const steps = [initial()];
    finishCurrentStartupStep([], 20, memory);
    finishCurrentStartupStep(steps, 20, memory);
    finishCurrentStartupStep(steps, 30, { ...memory, rssBytes: 5 });
    expect(steps[0]).toEqual({
      ...initial(),
      updatedAt: 20,
      finishedAt: 20,
      durationMs: 10,
      memoryAtEnd: memory,
    });
  });
});
