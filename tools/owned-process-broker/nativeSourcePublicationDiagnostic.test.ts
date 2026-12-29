import { describe, expect, it } from 'vitest';
import { sourcePublicationFailure } from './nativeSourcePublicationDiagnostic';

describe('source publication failure evidence', () => {
  it('retains the held reason without source details', () => {
    expect(sourcePublicationFailure('B', { phase: 'held', reason: 'cleanup-unconfirmed' })).toEqual({
      image: 'B', phase: 'held', reason: 'cleanup-unconfirmed',
    });
    expect(sourcePublicationFailure('A', { phase: 'held' })).toEqual({
      image: 'A', phase: 'held', reason: 'unknown',
    });
    expect(sourcePublicationFailure('B', { phase: 'held', reason: 'private path or error' })).toEqual({
      image: 'B', phase: 'held', reason: 'unknown',
    });
    expect(sourcePublicationFailure('B', { phase: 'published', reason: 'cleanup-unconfirmed' })).toBeUndefined();
  });
});
