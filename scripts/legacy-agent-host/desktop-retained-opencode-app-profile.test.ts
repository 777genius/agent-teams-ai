import assert from 'node:assert/strict';
import { test } from 'node:test';

import { retainedOpenCodeAppEnvironment } from './desktop-retained-opencode-app-profile.ts';

test('retained app environment forwards only the private desktop session fields', () => {
  const input = Object.freeze({
    HOME: '/TEST/main/home', XDG_CONFIG_HOME: '/TEST/main/config',
    XDG_DATA_HOME: '/TEST/main/data', XDG_CACHE_HOME: '/TEST/main/cache',
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: '/TEST/main/userData', AGENT_TEAMS_BACKEND: 'host',
    AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: '/TEST/main/descriptor.json',
  });
  const session = Object.freeze({
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/TEST/private-bus', XDG_CURRENT_DESKTOP: 'GNOME',
    DESKTOP_SESSION: 'gnome', DISPLAY: ':42', XAUTHORITY: '/TEST/private-display-auth',
    HOME: '/TEST/ambient/home', XDG_CONFIG_HOME: '/TEST/ambient/config',
    XDG_DATA_HOME: '/TEST/ambient/data', XDG_CACHE_HOME: '/TEST/ambient/cache',
    XDG_RUNTIME_DIR: '/TEST/private-runtime', GNOME_KEYRING_CONTROL: '/TEST/private-keyring',
    NODE_OPTIONS: '--inspect', TEST_PRIVATE_CREDENTIAL: 'TEST-not-inherited',
  });
  assert.deepEqual(retainedOpenCodeAppEnvironment(input, session), {
    ...input, AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/TEST/private-bus', XDG_CURRENT_DESKTOP: 'GNOME',
    DESKTOP_SESSION: 'gnome', DISPLAY: ':42', XAUTHORITY: '/TEST/private-display-auth',
  });
});

test('retained donor environment preserves its roots and selector without a session fallback', () => {
  const input = Object.freeze({
    HOME: '/TEST/donor/home', XDG_CONFIG_HOME: '/TEST/donor/config',
    XDG_DATA_HOME: '/TEST/donor/data', XDG_CACHE_HOME: '/TEST/donor/cache',
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: '/TEST/donor/userData', AGENT_TEAMS_BACKEND: 'legacy',
    DISPLAY: ':original', AGENT_TEAMS_DISABLE_SOURCEMAPS: '0',
  });
  const session = Object.freeze({
    DBUS_SESSION_BUS_ADDRESS: '', DESKTOP_SESSION: undefined,
    HOME: '/TEST/ambient/home', AGENT_TEAMS_BACKEND: 'host',
    AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: '/TEST/ambient/descriptor.json',
    NODE_OPTIONS: '--inspect', TEST_PRIVATE_CREDENTIAL: 'TEST-not-inherited',
  });
  assert.deepEqual(retainedOpenCodeAppEnvironment(input, session), {
    ...input, AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
  });
});
