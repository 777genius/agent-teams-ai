import { describe, expect, it } from 'vitest';

import {
  compareAppVersions,
  formatParsedAppVersion,
  getPrereleaseLabel,
  isPrereleaseVersion,
  normalizeAppVersion,
  parseAppVersion,
  shouldOfferAppUpdate,
} from './appVersion';

describe('app version parsing and ordering', () => {
  it('parses stable, prerelease and build versions', () => {
    expect(parseAppVersion('v2.20.1')).toEqual({
      major: 2,
      minor: 20,
      patch: 1,
      prerelease: [],
      build: [],
    });
    expect(parseAppVersion('2.20.0-beta.1')).toMatchObject({
      major: 2,
      minor: 20,
      patch: 0,
      prerelease: ['beta', '1'],
    });
    expect(parseAppVersion('2.20.0-rc.1+build.5')).toMatchObject({
      prerelease: ['rc', '1'],
      build: ['build', '5'],
    });
    expect(parseAppVersion('v02.17.7')).toBeNull();
    expect(parseAppVersion('runtime-v2.17.7')).toBeNull();
    expect(parseAppVersion(undefined)).toBeNull();
  });

  it('orders prerelease identifiers per semver 2.0.0', () => {
    const ordered = [
      '2.20.0-alpha',
      '2.20.0-alpha.1',
      '2.20.0-alpha.beta',
      '2.20.0-beta',
      '2.20.0-beta.2',
      '2.20.0-beta.11',
      '2.20.0-rc.1',
      '2.20.0',
    ];
    for (let index = 1; index < ordered.length; index += 1) {
      expect(compareAppVersions(ordered[index - 1]!, ordered[index]!)).toBe(-1);
      expect(compareAppVersions(ordered[index]!, ordered[index - 1]!)).toBe(1);
    }
    expect(compareAppVersions('v2.20.0+build1', '2.20.0+build2')).toBe(0);
    expect(compareAppVersions('2.20.0', 'not-a-version')).toBeNull();
  });

  it('derives a generic prerelease label without hardcoded channels', () => {
    expect(getPrereleaseLabel('2.20.0-beta.2')).toBe('BETA');
    expect(getPrereleaseLabel('2.20.0-alpha.1')).toBe('ALPHA');
    expect(getPrereleaseLabel('2.20.0-preview.3')).toBe('PREVIEW');
    expect(getPrereleaseLabel('2.20.0')).toBeNull();
    expect(isPrereleaseVersion('2.20.0-rc.1')).toBe(true);
    expect(isPrereleaseVersion('2.20.0')).toBe(false);
  });

  it('lets stable clients stay stable while prerelease clients advance and graduate', () => {
    expect(shouldOfferAppUpdate('2.20.0', '2.20.1')).toBe(true);
    expect(shouldOfferAppUpdate('2.20.0', '2.21.0-beta.1')).toBe(false);
    expect(shouldOfferAppUpdate('2.20.0-beta.1', '2.20.0-beta.2')).toBe(true);
    expect(shouldOfferAppUpdate('2.20.0-beta.1', '2.20.0')).toBe(true);
    expect(shouldOfferAppUpdate('2.20.0', '2.19.0')).toBe(false);
    expect(shouldOfferAppUpdate('2.20.0', 'not-a-version')).toBe(false);
  });

  it('normalizes leading v without dropping prerelease metadata', () => {
    expect(normalizeAppVersion('v2.20.0-beta.1')).toBe('2.20.0-beta.1');
    expect(formatParsedAppVersion(parseAppVersion('v2.20.0-beta.1')!)).toBe('2.20.0-beta.1');
  });
});
