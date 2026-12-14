import assert from 'node:assert/strict';
import test from 'node:test';

import { windowsNativeToolchainEnvironment } from './windows-build-environment.mjs';

test('preserves the existing compiler discovery and CIM environment keys case-insensitively', () => {
  const expected = Object.fromEntries([
    'programdata', 'allusersprofile', 'systemdrive', 'vsinstalldir', 'vcinstalldir',
    'vctoolsinstalldir', 'vctoolsversion', 'visualstudioversion', 'windowssdkdir',
    'windowssdkversion', 'windowssdkbinpath', 'windowssdkverbinpath', 'windowssdklibversion',
    'universalcrtsdkdir', 'ucrtversion', 'include', 'lib', 'libpath',
    'vs170comntools', 'vs180comntools', 'vscmd_arg_host_arch', 'vscmd_arg_tgt_arch',
    'programfiles', 'programfiles(x86)', 'programw6432', 'commonprogramfiles',
    'commonprogramfiles(x86)', 'commonprogramw6432', 'psmodulepath',
  ]
    .map((key, index) => [index % 2 ? key.toUpperCase() : key, `TEST-toolchain-${index}`]));
  const inherited = { ...expected, HOME: 'foreign-home', USERPROFILE: 'foreign-profile', APPDATA: 'foreign-app',
    TMP: 'foreign-temp', NODE_OPTIONS: '--require foreign', ANTHROPIC_API_KEY: 'foreign-key',
    ANTHROPIC_BASE_URL: 'https://foreign.invalid', OPENAI_API_KEY: 'foreign-key', GH_TOKEN: 'foreign-token',
    AGENT_TEAMS_BACKEND: 'legacy', OPENCODE_CONFIG: 'foreign-config', SOME_UNRELATED_CREDENTIAL: 'foreign' };
  const before = { ...inherited };
  assert.deepEqual(windowsNativeToolchainEnvironment(inherited), expected);
  assert.deepEqual(inherited, before);
  assert.deepEqual(windowsNativeToolchainEnvironment({}), {});
});
