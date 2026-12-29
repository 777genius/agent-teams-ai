import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';

import { captureTeamHostSourceInstallation } from '../dist/composition/readProfile.js';

// Stage 1 genuine checkpoint donor 1d0f97f55de566036c970eab4f36b84620afdb3f. Its naturally
// compiled dist/cli.js must stay byte-identical to the current entry: the entry digest is part
// of the captured owner identity (scripts/legacy-agent-host/desktop-claude-checkpoint-upgrade.ts).
const DONOR_ENTRY_SOURCE_SHA256 = '48d05280ffb3f26027d6645ebbdf365335468194ddb36b98cf29d4726645980a';

test('stable Host entry source stays identical to the genuine checkpoint donor entry', () => {
  const source = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8').replace(
    /\r\n/gu,
    '\n'
  );
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    DONOR_ENTRY_SOURCE_SHA256,
    'move new startup inputs into Host construction instead of changing src/cli.ts'
  );
});

test('Main source installation is captured only on the process transport', () => {
  const processStreams = { input: process.stdin, output: process.stdout };
  const profile = {
    LEGACY_AGENT_HOST_PROFILE_PATH: '/TEST/host-profile.json',
    LEGACY_AGENT_HOST_PROFILE_SHA256: 'a'.repeat(64),
  };
  const desktop = {
    ...profile,
    LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'desktop',
    LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_PATH: '/TEST/desktop-descriptor.json',
    LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256: 'b'.repeat(64),
  };
  assert.equal(captureTeamHostSourceInstallation(processStreams, profile), undefined);
  assert.deepEqual(captureTeamHostSourceInstallation(processStreams, desktop), {
    kind: 'file-desktop',
    profile: { path: '/TEST/host-profile.json', sha256: 'a'.repeat(64) },
    descriptor: { path: '/TEST/desktop-descriptor.json', sha256: 'b'.repeat(64) },
  });
  assert.deepEqual(
    captureTeamHostSourceInstallation(processStreams, {
      ...profile,
      LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'host-profile',
    }),
    { kind: 'file-host-profile', profile: { path: '/TEST/host-profile.json', sha256: 'a'.repeat(64) } }
  );
  for (const [name, env, message] of [
    ['unknown kind', { ...profile, LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'programmatic' }, /Invalid source installation/u],
    ['descriptor without kind', { ...desktop, LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: undefined }, /Invalid source installation/u],
    ['host-profile with descriptor', { ...desktop, LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'host-profile' }, /Invalid source installation/u],
    ['desktop without descriptor digest', { ...desktop, LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256: '' }, /Invalid source installation/u],
    ['desktop without profile digest', { ...desktop, LEGACY_AGENT_HOST_PROFILE_SHA256: '' }, /Invalid host profile/u],
    ['kind without profile', { LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'host-profile' }, /Invalid host profile/u],
  ] as const)
    assert.throws(() => captureTeamHostSourceInstallation(processStreams, env), message, name);
  const pipe = new PassThrough();
  try {
    for (const streams of [
      { input: pipe, output: pipe },
      { input: process.stdin, output: pipe },
      { input: pipe, output: process.stdout },
    ])
      assert.equal(
        captureTeamHostSourceInstallation(streams, {
          ...desktop,
          LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'invalid',
        }),
        undefined,
        'in-process composition must not consume the process source installation'
      );
  } finally {
    pipe.destroy();
  }
});
