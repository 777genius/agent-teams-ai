import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildOpenCodeManagementEnvironment,
  buildOpenCodeMemberEnvironment,
} from '../dist/adapters/providers/nativeLaunchEnvironment.js';
import { encodeLaunch } from '../dist/owned-process/codec.js';

type Environment = Record<string, string>;
const builders: Record<'member' | 'management', (environment: Environment) => Environment> = {
  member: (environment) => buildOpenCodeMemberEnvironment(environment, {}, 'TEST-password'),
  management: (environment) =>
    buildOpenCodeManagementEnvironment(environment, {}, {
      password: 'TEST-password',
      witnessAgent: 'TEST-witness',
      witness: 'TEST witness',
      coordination: false,
    }),
};
const auditKeys = (environment: Environment) =>
  Object.keys(environment).filter((key) => key.toUpperCase() === 'NPM_CONFIG_AUDIT');
// The same validation every Windows captured launch passes before allocation.
const windowsLaunch = (environment: Environment) =>
  encodeLaunch({
    executable: 'C:\\TEST\\opencode.exe',
    commandLine: '"C:\\TEST\\opencode.exe" serve',
    cwd: 'C:\\TEST',
    environment: Object.entries(environment).map(([key, value]) => `${key}=${value}`),
  });

test('OpenCode launches skip npm audit unless the user environment already chose it in any case', () => {
  for (const [name, build] of Object.entries(builders)) {
    assert.equal(build({ HOME: '/TEST' }).npm_config_audit, 'false', name);

    const posix = build({ HOME: '/TEST', npm_config_audit: 'true' });
    assert.deepEqual(auditKeys(posix), ['npm_config_audit'], name);
    assert.equal(posix.npm_config_audit, 'true', `${name} keeps the user's explicit choice`);

    const windows = build({ USERPROFILE: 'C:\\TEST', NPM_CONFIG_AUDIT: 'true' });
    assert.deepEqual(auditKeys(windows), ['NPM_CONFIG_AUDIT'], name);
    assert.equal(windows.NPM_CONFIG_AUDIT, 'true', name);
    assert.doesNotThrow(() => windowsLaunch(windows), `${name} stays a valid Windows launch`);
  }
  assert.throws(
    () => windowsLaunch({ NPM_CONFIG_AUDIT: 'true', npm_config_audit: 'false' }),
    /duplicate environment name/u,
    'a second spelling would be refused, so the builders must not add one'
  );
});
