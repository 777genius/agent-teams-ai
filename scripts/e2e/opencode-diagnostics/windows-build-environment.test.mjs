import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { isolatedEnvironment } from './platform.mjs';
import { windowsNativeToolchainEnvironment } from './windows-build-environment.mjs';

test('preserves the existing compiler discovery and CIM environment keys case-insensitively', () => {
  const expected = Object.fromEntries([
    'programdata', 'allusersprofile', 'systemdrive', 'vsinstalldir', 'vcinstalldir',
    'vctoolsinstalldir', 'vctoolsversion', 'visualstudioversion', 'windowssdkdir',
    'windowssdkversion', 'windowssdkbinpath', 'windowssdkverbinpath', 'windowssdklibversion',
    'universalcrtsdkdir', 'ucrtversion', 'include', 'lib', 'libpath',
    'vs170comntools', 'vs180comntools', 'vscmd_arg_host_arch', 'vscmd_arg_tgt_arch',
    'cmake_generator',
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

// A selected build generator must survive both existing TEST environment boundaries.
// CMake hooks and account/runtime overrides remain outside that build selection.
test('keeps an explicit supported generator through private Desktop isolation', () => {
  const generator = 'Visual Studio 17 2022';
  const inherited = {
    CMAKE_GENERATOR: generator,
    CMAKE_TOOLCHAIN_FILE: 'foreign-toolchain.cmake',
    CMAKE_PROJECT_TOP_LEVEL_INCLUDES: 'foreign-hook.cmake',
    HOME: 'foreign-home',
    USERPROFILE: 'foreign-profile',
    ANTHROPIC_API_KEY: 'foreign-key',
    NODE_OPTIONS: '--require foreign',
  };
  const compiler = windowsNativeToolchainEnvironment(inherited);
  assert.deepEqual(compiler, { CMAKE_GENERATOR: generator });
  const root = path.join(tmpdir(), 'TEST-cmake-generator-profile');
  const data = {
    platform: process.platform,
    home: path.join(root, 'home'),
    userData: path.join(root, 'user-data'),
    bin: path.join(root, 'bin'),
    temp: path.join(root, 'tmp'),
    node: process.execPath,
    opencode: path.join(root, 'native-opencode'),
  };
  const desktop = isolatedEnvironment(data, { ...inherited, ...compiler });
  assert.equal(desktop.CMAKE_GENERATOR, generator);
  assert.equal(desktop.HOME, data.home);
  assert.equal(desktop.USERPROFILE, data.home);
  for (const key of ['CMAKE_TOOLCHAIN_FILE', 'CMAKE_PROJECT_TOP_LEVEL_INCLUDES',
    'ANTHROPIC_API_KEY', 'NODE_OPTIONS']) assert(!Object.hasOwn(desktop, key));
});
