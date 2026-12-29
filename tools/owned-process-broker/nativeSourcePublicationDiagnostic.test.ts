import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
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

  it('pins the source and built modules supplying the refusal schema', () => {
    const profile = readFileSync(new URL('./nativeEmulatedSourceProfile.ts', import.meta.url), 'utf8');
    const pins = profile.slice(profile.indexOf('const diagnosticPins ='), profile.indexOf('const refusals ='));
    expect(pins).toContain("'composition/runtimeSourceContracts'");
    expect(pins).toContain("'management/runtimeSourceVerification'");
    expect(pins).toContain("['src', 'dist']");
  });
});
