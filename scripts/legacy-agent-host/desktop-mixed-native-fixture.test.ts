import {
  assertMixedRestartProcessConservation,
  selectMixedProcessChildren,
  mixedRuntimeOpeningDeadline,
} from './desktop-mixed-process-proof.ts';
import {
  startNativeTeamModel,
  CONTEXT_MARKER as claudeContext,
} from '../../packages/legacy-agent-host/tests/fixtures/native-claude-team/model.ts';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { digest, effectId } from '../../packages/legacy-agent-host/dist/team/identity.js';
import {
  createMixedTaskNoticeReader,
  mixedBinding,
  type ObservedMixedTaskNotice,
} from '../../packages/legacy-agent-host/tests/fixtures/native-mixed-task-notifications.ts';
import { initialMixedBusinessTurns, mixedInputAccounting } from './desktop-mixed-input-proof.ts';
import { assertMixedSavedSettings, mixedConfiguredMembers, mixedDescription, observeMixedProjectLaunchPermissions } from './desktop-mixed-dialog-settings.ts';
import { runDesktopMixedGroupUiSmoke } from './desktop-mixed-group-ui-smoke.ts';
import type { DesktopMixedModels } from './desktop-mixed-native-fixture.ts';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  startCodexModel,
  CONTEXT_MARKER as codexContext,
} from '../../packages/legacy-agent-host/tests/fixtures/native-codex-team/model.ts';
import {
  startOpenCodeModel,
  CONTEXT_MARKER as openCodeContext,
  type SettingsModelProbe,
} from '../../packages/legacy-agent-host/tests/fixtures/native-opencode-team/model.ts';
import {
  MIXED_OPENCODE_V2_REQUEST_MS,
  mixedDesktopTeamName,
  mixedOwnerClientProfile,
  readMixedCapturedPrincipal,
  readMixedLiveMembershipIdentity,
} from './desktop-mixed-native-fixture.ts';
import { openProjectTeamFixture } from '../../packages/legacy-agent-host/tests/projectTeamFixture.ts';
import { selectDesktopProjectExecution } from './desktop-created-project-selection.ts';

const prompt = 'Reply only OK. Do not use tools, access files or run commands.';

test('mixed group smoke accepts exact fixed membership in either roster order without changing retained data', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'TEST-mixed-group-selection-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'hoststore/teams', mixedDesktopTeamName);
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'group-chats.json');
  const afterSelection = new Error('TEST stop before directed group delivery');
  const cases = [
    { label: 'current lead-first roster', names: ['team-lead', 'bob', 'carol'], valid: true },
    { label: 'alphabetical roster', names: ['bob', 'carol', 'team-lead'], valid: true },
    { label: 'foreign member', names: ['team-lead', 'bob', 'alice'], valid: false },
    { label: 'missing member', names: ['team-lead', 'bob'], valid: false },
    { label: 'duplicate replaces member', names: ['team-lead', 'bob', 'bob'], valid: false },
    { label: 'extra duplicate', names: ['team-lead', 'bob', 'carol', 'bob'], valid: false },
  ];
  for (const { label, names, valid } of cases) {
    const saved = JSON.stringify({ groups: [{ id: 'TEST-original-group', name: 'TEST-mixed-group',
      membership: { kind: 'fixed', memberNames: names } }] });
    await writeFile(path, saved);
    const inserted: unknown[] = [], checked: string[] = [];
    let selectionPassed = false;
    const cdp = {
      async send(method: string, params?: Record<string, unknown>) {
        if (method === 'Input.insertText') inserted.push(params?.text);
        return {};
      },
      async evaluate(expression: string) {
        if (expression.includes('message-composer-recipient-selector')) {
          selectionPassed = true;
          throw afterSelection;
        }
        if (expression.includes("getAttribute('data-state')")) {
          checked.push(expression);
          return 'checked';
        }
        if (expression.includes('scrollHeight')) return { visible: true };
        if (expression.includes('const elements =')) return { x: 1, y: 1, text: '', tag: 'BUTTON' };
        if (expression.startsWith('document.querySelector(') || expression.startsWith('!document.querySelector(')) return true;
        assert.fail('unexpected synthetic group-creation read: ' + expression);
      },
    };
    await assert.rejects(runDesktopMixedGroupUiSmoke(cdp, {
      root, teamName: mixedDesktopTeamName, models: {} as DesktopMixedModels,
      launchId: 'TEST-original-launch', assertOwnedRenderer() {}, step() {},
    }), (error: unknown) => valid ? error === afterSelection :
      error instanceof assert.AssertionError && error.operator === 'deepStrictEqual', label);
    assert.equal(selectionPassed, valid, label);
    assert.equal(checked.length, 3, 'all original selected checkboxes remain required');
    assert.deepEqual(inserted, ['TEST-mixed-group'], 'no group delivery input after the selection seam');
    assert.equal(await readFile(path, 'utf8'), saved, 'comparison never reorders or rewrites the saved group');
  }
});

const providers = [
  {
    provider: 'codex',
    start: startCodexModel,
    route: '/v1/responses',
    probe: {
      model: 'TEST-model',
      input: [{ role: 'user', content: prompt }],
      tools: [{ type: 'function', name: 'exec_command' }],
    },
    mixedHistory: {
      input: [
        { role: 'assistant', content: 'prior native output' },
        { role: 'user', content: prompt },
      ],
    },
    business: {
      input: [
        { role: 'developer', content: codexContext },
        { role: 'user', content: 'CODEX_TEAM_ONE' },
      ],
      tools: [
        {
          type: 'namespace',
          name: 'mcp__team',
          tools: [
            'task_create',
            'task_set_owner',
            'task_start',
            'task_add_comment',
            'task_complete',
            'message_send',
          ].map((name) => ({ name })),
        },
        { type: 'function', name: 'exec_command' },
      ],
    },
  },
  {
    provider: 'opencode',
    start: startOpenCodeModel,
    route: '/v1/chat/completions',
    probe: { model: 'TEST-model', messages: [{ role: 'user', content: prompt }], tools: [] },
    mixedHistory: {
      messages: [
        { role: 'assistant', content: 'prior native output' },
        { role: 'user', content: prompt },
      ],
    },
    business: {
      messages: [
        { role: 'system', content: openCodeContext },
        { role: 'user', content: 'OPENCODE_TEAM_ONE' },
      ],
      tools: [
        'task_create',
        'task_set_owner',
        'task_start',
        'task_add_comment',
        'task_complete',
        'message_send',
      ]
        .map((name) => ({ type: 'function', function: { name: 'team_' + name } }))
        .concat([{ type: 'function', function: { name: 'bash' } }]),
    },
  },
] as const;

for (const selected of providers) {
  test(`${selected.provider} opt-in finite probes never consume business turns or resolve a principal`, async (t) => {
    let principalReads = 0;
    let settingsProbe: SettingsModelProbe | 'idle' | undefined;
    const settings: SettingsModelProbe[] = selected.provider === 'opencode' ? [
      { step: 'global-default', model: 'TEST-model' },
      { step: 'project-default', model: 'TEST-project-model' },
      { step: 'project-test', model: 'TEST-project-model' },
      { step: 'local-limits', model: 'TEST-model', outputTokens: 1536 },
    ] : [];
    const model = await selected.start({
      allowModelProbes: true,
      ...(selected.provider === 'opencode' ? { settingsProbe: () => settingsProbe } : {}),
      principalId: () => {
        principalReads++;
        throw new Error('no captured grant before launch');
      },
    });
    t.after(() => model.close());
    const send = (body: unknown) =>
      fetch(model.url + selected.route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    for (const expected of settings) {
      settingsProbe = expected;
      const response = await send({
        ...selected.probe, model: expected.model,
        ...(expected.outputTokens === undefined ? {} : { max_tokens: expected.outputTokens }),
      });
      assert.equal(response.status, 200);
      const wire = await response.text();
      assert.match(wire, /OK/);
      assert.doesNotMatch(wire, /function_call|tool_calls/);
    }
    settingsProbe = undefined;
    for (let i = 0; i < 8; i++) {
      const response = await send(selected.probe);
      assert.equal(response.status, 200);
      const wire = await response.text();
      assert.match(wire, /OK/);
      assert.doesNotMatch(wire, /function_call|tool_calls/);
    }
    assert.equal(model.probes.length, 8 + settings.length);
    assert.deepEqual(model.probes.slice(0, settings.length), settings.map(expected => ({
      requestedModel: expected.model,
      settingsStep: expected.step,
      ...(expected.outputTokens === undefined ? {} : { requestedOutputTokens: expected.outputTokens }),
    })));
    assert.equal(principalReads, 0);
    assert.equal(model.observations.length, 0);
    const business = await send(selected.business);
    assert.equal(business.status, 200);
    assert.match(await business.text(), /task_create/);
    assert.equal(model.observations.length, 1, 'business step zero remains available after probes');
    const ninth = await send(selected.probe);
    assert.equal(ninth.status, 400);
    await ninth.text();
    assert.equal(model.probes.length, 8 + settings.length);
    assert.equal(model.failures.length, 1);
  });

  test(`${selected.provider} original default and prior assistant history cannot become model preflight success`, async (t) => {
    const original = await selected.start();
    const enabled = await selected.start({ allowModelProbes: true });
    t.after(() => Promise.all([original.close(), enabled.close()]));
    for (const [model, body] of [
      [original, selected.probe],
      [enabled, selected.mixedHistory],
    ] as const) {
      const response = await fetch(model.url + selected.route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
      await response.text();
      assert.equal(model.probes.length, 0);
      assert.equal(model.observations.length, 0);
      assert.equal(model.failures.length, 1);
    }
  });
}

test('Claude cold Launch phase permits one fresh preflight, never a same-phase replay', async (t) => {
  let phase: 'native' | 'cold-readback' = 'native';
  const model = await startNativeTeamModel({
    allowModelProbes: true,
    modelProbePhase: () => phase,
    principalId: () => { throw new Error('no grant before launch'); },
  });
  t.after(() => model.close());
  const send = () => fetch(model.url + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-opus-4-6', output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: 'Reply only OK. Do not use tools, access files or run commands.' }],
      tools: [],
    }),
  });
  for (let i = 0; i < 8; i++) {
    const response = await send();
    assert.equal(response.status, 200);
    await response.text();
  }
  assert.equal(model.probes.length, 8);
  assert.equal(model.observations.length, 0);
  phase = 'cold-readback';
  const cold = await send();
  assert.equal(cold.status, 200);
  await cold.text();
  assert.deepEqual(model.probes[8], {
    phase: 'cold-readback', requestedModel: 'claude-opus-4-6', requestedEffort: 'medium',
  });
  const replay = await send();
  assert.equal(replay.status, 400);
  await replay.text();
  assert.equal(model.probes.length, 9);
  assert.equal(model.failures.length, 1);
  assert.match(model.failures[0]!, /finite native cold-readback model probe budget/);
  assert.equal(model.observations.length, 0, 'preflight never becomes a business turn');
});

test('a mixed V2 cold Launch may renew the Claude proof once, never a third time', async (t) => {
  let phase: 'native' | 'cold-readback' = 'native';
  const model = await startNativeTeamModel({
    allowModelProbes: true,
    modelProbePhase: () => phase,
    coldReadbackProbeLimit: 2,
    principalId: () => { throw new Error('no grant before launch'); },
  });
  t.after(() => model.close());
  const send = () => fetch(model.url + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-opus-4-6', output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: 'Reply only OK. Do not use tools, access files or run commands.' }],
      tools: [],
    }),
  });
  assert.equal((await send().then(async r => { await r.text(); return r; })).status, 200);
  phase = 'cold-readback';
  for (let i = 0; i < 2; i++) {
    const response = await send();
    assert.equal(response.status, 200);
    await response.text();
  }
  const third = await send();
  assert.equal(third.status, 400);
  await third.text();
  assert.equal(model.probes.filter(probe => probe.phase === 'cold-readback').length, 2);
  assert.equal(model.failures.length, 1);
  assert.match(model.failures[0]!, /finite native cold-readback model probe budget/);
});

test('Claude mixed opt-in allows nine native probes and refuses the tenth without a business grant', async (t) => {
  let principalReads = 0;
  const model = await startNativeTeamModel({
    allowModelProbes: true,
    nativeModelProbeLimit: 9,
    principalId: () => { principalReads++; throw new Error('no captured business grant'); },
  });
  t.after(() => model.close());
  const send = () => fetch(model.url + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-opus-4-6', output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: prompt }], tools: [],
    }),
  });
  for (let i = 0; i < 9; i++) {
    const response = await send();
    assert.equal(response.status, 200);
    const wire = await response.text();
    assert.match(wire, /OK/);
    assert.doesNotMatch(wire, /tool_use/);
  }
  assert.equal(model.probes.length, 9);
  assert.deepEqual(model.failures, []);
  assert.equal(model.observations.length, 0);
  assert.equal(principalReads, 0);
  const tenth = await send();
  assert.equal(tenth.status, 400);
  await tenth.text();
  assert.equal(model.probes.length, 9);
  assert.equal(model.failures.length, 1);
  assert.match(model.failures[0]!, /finite native model probe request budget/);
  assert.equal(model.observations.length, 0, 'rejected preflight cannot consume a business turn');
  assert.equal(principalReads, 0, 'preflight budget never resolves a business principal');
});

for (const hotCount of [6, 8, 9] as const) {
  test(`Claude mixed ${hotCount} native probes permit exactly one cold preflight, then refuse replay`, async (t) => {
    let phase: 'native' | 'cold-readback' = 'native';
    let principalReads = 0;
    const model = await startNativeTeamModel({
      allowModelProbes: true,
      nativeModelProbeLimit: 9,
      modelProbePhase: () => phase,
      principalId: () => { principalReads++; throw new Error('no captured business grant'); },
    });
    t.after(() => model.close());
    const send = () => fetch(model.url + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-opus-4-6', output_config: { effort: 'medium' },
        messages: [{ role: 'user', content: prompt }], tools: [],
      }),
    });
    for (let i = 0; i < hotCount; i++) {
      const response = await send();
      assert.equal(response.status, 200);
      await response.text();
    }
    const hot = structuredClone(model.probes);
    assert.equal(hot.length, hotCount);
    phase = 'cold-readback';
    const cold = await send();
    assert.equal(cold.status, 200);
    assert.match(await cold.text(), /OK/);
    assert.deepEqual(model.probes, [...hot, {
      phase: 'cold-readback', requestedModel: 'claude-opus-4-6', requestedEffort: 'medium',
    }]);
    const replay = await send();
    assert.equal(replay.status, 400);
    await replay.text();
    assert.equal(model.probes.length, hotCount + 1);
    assert.equal(model.failures.length, 1);
    assert.match(model.failures[0]!, /finite native cold-readback model probe budget/);
    assert.equal(model.observations.length, 0);
    assert.equal(principalReads, 0);
  });
}

test('mixed principal callback requires exact canonical capture delivery and live registered grant', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'TEST-desktop-backend-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'hoststore/teams', mixedDesktopTeamName, '.host-owner');
  await mkdir(directory, { recursive: true });
  const members = [
    { memberId: 'TEST-actual-lead', name: 'team-lead', role: 'lead' },
    {
      memberId: 'TEST-actual-codex',
      name: 'bob',
      role: 'member',
      settings: { providerId: 'codex' },
    },
    {
      memberId: 'TEST-actual-opencode',
      name: 'carol',
      role: 'member',
      settings: { providerId: 'opencode' },
    },
  ];
  const capture = {
    launchId: 'TEST-actual-run',
    members: members.map((member, index) => ({
      memberId: member.memberId,
      principalId: `agent:TEST-registered-${index}`,
      delivery: { runId: 'TEST-actual-run', memberId: member.memberId },
    })),
  };
  const grants = members.map((member, index) => ({
    memberName: member.name,
    principalId: capture.members[index]!.principalId,
    permissions: ['read', 'task.write', 'message.write', 'process.write'],
    revoked: false,
  }));
  const state = {
    savedSettings: { providerId: 'anthropic' },
    members,
    runtimeCaptures: [capture],
    grants,
  };
  const save = () => writeFile(join(directory, 'state.json'), JSON.stringify(state));
  await save();
  for (const [provider, principal] of [
    ['claude', 'agent:TEST-registered-0'],
    ['codex', 'agent:TEST-registered-1'],
    ['opencode', 'agent:TEST-registered-2'],
  ] as const)
    assert.equal(readMixedCapturedPrincipal(root, provider), principal);
  await writeFile(join(directory, 'state.json'), JSON.stringify({ ...state, runtimeCaptures: [] }));
  assert.throws(() => readMixedCapturedPrincipal(root, 'codex'));
  assert.equal(readMixedCapturedPrincipal(root, 'codex', () => state), 'agent:TEST-registered-1');
  await save();
  await writeFile(
    join(directory, 'state.json'),
    JSON.stringify({
      ...state,
      members: members.map((member) =>
        member.name === 'bob' ? { ...member, settings: undefined } : member
      ),
    })
  );
  assert.throws(
    () => readMixedCapturedPrincipal(root, 'codex'),
    'missing peer settings remain invalid'
  );
  await save();
  assert.notEqual(readMixedCapturedPrincipal(root, 'codex'), 'bob-session');
  grants[1]!.revoked = true;
  await save();
  assert.throws(() => readMixedCapturedPrincipal(root, 'codex'));
  grants[1]!.revoked = false;
  capture.members[1]!.delivery.runId = 'TEST-other-run';
  await save();
  assert.throws(() => readMixedCapturedPrincipal(root, 'codex'));

  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: mixedDesktopTeamName };
  const peers = members.slice(0, 2).map((member, index) => ({ ...member,
    delivery: { ...binding, runId: 'TEST-live-run', memberId: member.memberId, generation: `peer-${index}` } }));
  const source = { commandId: 'TEST-capture', configurationRevision: 'a'.repeat(64), members: peers };
  const registered = { ...source, launchId: 'TEST-live-run', members: peers.map((member, index) => ({
    memberId: member.memberId, principalId: `agent:TEST-live-peer-${index}`, delivery: member.delivery })) };
  const peerSelections = peers.map(member => { const { teamName: _team, ...delivery } = member.delivery;
    return { memberId: member.memberId, binding: delivery, configurationDigest: 'b'.repeat(64) }; });
  const liveState = { binding, savedSettings: { providerId: 'anthropic' }, members: [...peers] as Record<string, unknown>[],
    runtimeCaptures: [registered], grants: peers.map((member, index) => ({ memberName: member.name,
      principalId: registered.members[index]!.principalId, permissions: [...grants[0]!.permissions], revoked: false })),
    rosterCommands: [] as Record<string, unknown>[] };
  const launch = { definition: { launchId: registered.launchId, capture: source,
    members: [...peerSelections] as Record<string, unknown>[] }, liveMembership: [] as Record<string, unknown>[] };
  await mkdir(join(directory, 'launches'), { recursive: true });
  const saveLive = async () => {
    await writeFile(join(directory, 'state.json'), JSON.stringify(liveState));
    await writeFile(join(directory, 'launches', digest(registered.launchId) + '.json'), JSON.stringify(launch));
  };
  await saveLive();
  assert.equal(readMixedLiveMembershipIdentity(root, 'claude').principalId, registered.members[0]!.principalId);
  assert.equal(readMixedLiveMembershipIdentity(root, 'codex').principalId, registered.members[1]!.principalId);
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode'), 'no target can be invented from the two peers');
  const install = (commandId: string, kind: 'add' | 'restore', generation: number) => {
    const memberId = 'TEST-live-carol', requestDigest = digest({ commandId }), revision = digest({ commandId, generation });
    const fresh = effectId('live-roster-agent', binding.teamId, commandId, memberId, requestDigest);
    const principalId = `agent:${fresh}`, settings = { providerId: 'opencode', model: 'local/TEST-model' };
    const current = { memberId, name: 'carol', role: 'member', settings,
      delivery: { ...binding, runId: registered.launchId, memberId, generation: `live-${generation}` } };
    const captured = { commandId, requestDigest, sourceCaptureDigest: runtimeDigest(source), launchId: registered.launchId,
      workspace: join(root, 'workspace'), member: { memberId, name: 'carol', settings },
      configurationDigest: digest({ commandId, profile: true }), runtimeGeneration: generation };
    const { configurationDigest: _digest, runtimeGeneration: _generation, ...origin } = captured;
    const { teamName: _teamName, ...delivery } = current.delivery;
    const selected = { memberId, binding: delivery, configurationDigest: captured.configurationDigest,
      configRevision: `live-${runtimeDigest(origin)}`, runtimeGeneration: generation };
    const view = { commandId, teamId: binding.teamId, requestDigest, sourceCaptureDigest: runtimeDigest(source),
      captureDigest: runtimeDigest(captured), target: { memberId, name: 'carol', provider: 'opencode',
        workspace: captured.workspace, configurationDigest: captured.configurationDigest } };
    const fingerprint = digest({ commandId, fingerprint: true }), expectedRevision = digest({ commandId, before: true });
    liveState.rosterCommands.push({ commandId, fingerprint, revision, liveMembership: { phase: 'completed',
      input: { expectedRevision }, requestDigest, launchId: registered.launchId, sourceCaptureDigest: runtimeDigest(source),
      delta: { kind, targetId: memberId }, capture: view,
      selection: { principalId, delivery: current.delivery, configurationDigest: selected.configurationDigest } } });
    launch.liveMembership.push({ intent: { commandId, memberId, requestDigest, sourceCaptureDigest: runtimeDigest(source),
      expectedRevision, launchId: registered.launchId, originalFingerprint: fingerprint }, phase: 'selected',
      rosterRevision: revision, capture: captured, captureDigest: runtimeDigest(captured), selected });
    liveState.members = [...peers, current]; launch.definition.members = [...peerSelections, selected];
    for (const grant of liveState.grants) if (grant.memberName === 'carol') grant.revoked = true;
    liveState.grants.push({ memberName: 'carol', principalId, permissions: [...grants[0]!.permissions], revoked: false });
    return { commandId, memberId };
  };
  const first = install('TEST-add', 'add', 1); await saveLive();
  const firstIdentity = readMixedLiveMembershipIdentity(root, 'opencode', first);
  assert.equal(firstIdentity.commandId, first.commandId);
  for (const key of ['backendId', 'teamId'] as const) {
    const delivery = liveState.members.at(-1)!.delivery as Record<string, unknown>;
    const selected = launch.definition.members.at(-1)!.binding as Record<string, unknown>;
    delivery[key] = selected[key] = 'TEST-foreign'; await saveLive();
    assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', first));
    delivery[key] = selected[key] = binding[key];
  }
  await saveLive();
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', { ...first, commandId: 'TEST-foreign' }));
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', { ...first, memberId: peers[0]!.memberId }));
  liveState.grants.at(-1)!.revoked = true; await saveLive();
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', first));
  liveState.grants.at(-1)!.revoked = false;
  const second = install('TEST-restore', 'restore', 2); await saveLive();
  const secondIdentity = readMixedLiveMembershipIdentity(root, 'opencode', second);
  assert.notEqual(secondIdentity.principalId, firstIdentity.principalId);
  assert.notEqual(secondIdentity.sessionId, firstIdentity.sessionId);
  assert.notDeepEqual(secondIdentity.binding, firstIdentity.binding);
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', first), 'old exact command cannot select the restored generation');
  const unchanged = JSON.stringify({ liveState, launch });
  assert.equal(readMixedLiveMembershipIdentity(root, 'claude').principalId, registered.members[0]!.principalId);
  assert.equal(JSON.stringify({ liveState, launch }), unchanged, 'the TEST reader has no publication effect');
  launch.definition.members.at(-1)!.configurationDigest = 'f'.repeat(64); await saveLive();
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'opencode', second));
});

test('live membership reads the exact registry-selected project execution and refuses substituted owner state', async t => {
  const root = await mkdtemp(join(tmpdir(), 'TEST-desktop-backend-'));
  await mkdir(join(root, 'hoststore'));
  const f = openProjectTeamFixture(join(root, 'hoststore'));
  t.after(async () => { f.close(); await rm(root, { recursive: true, force: true }); });
  const logical = f.registry.create('TEST-original-logical-create', { contextId: f.contextId,
    teamName: mixedDesktopTeamName, savedSettings: { cwd: f.project, projectContextMode: 'per_project', providerId: 'anthropic' },
    members: [{ name: 'bob', memberSettings: { providerId: 'codex' } }] }).record;
  f.prepare(logical, 'TEST-original-project-launch');
  const child = f.child(logical), registryPath = join(f.root, '.host-team-registry/records');
  const records = await Promise.all((await readdir(registryPath)).map(async name => JSON.parse(await readFile(join(registryPath, name), 'utf8'))));
  const discovery = { state: 'ready', bindings: f.registry.list(f.contextId).teams.map(value => ({
    handle: { handleId: value.binding.handleId }, ownerResourceRef: 'TEST-original-owner',
    teamResourceRef: `TEST-team:${value.teamId}`, projectContextMode: value.projectContextMode,
    ...(value.projectContext ? { projectContext: { logicalHandleId: value.projectContext.logicalHandleId,
      projectPath: value.projectContext.projectPath, workContextId: value.projectContext.workContextId } } : {}),
  })) };
  const selected = selectDesktopProjectExecution(records, { profile: f.profile, contextId: f.contextId,
    projectPath: f.project, ownerResourceRef: 'TEST-original-owner' }, logical.teamName, discovery);
  assert.equal(selected.execution.teamId, child.teamId);
  const directory = join(root, 'hoststore/teams', child.teamName, '.host-owner');
  const logicalPath = join(root, 'hoststore/teams', logical.teamName, '.host-owner/state.json');
  const originalLogical = await readFile(logicalPath, 'utf8');
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  const runId = 'TEST-original-project-run';
  const members = state.members.map((member: Record<string, unknown>, index: number) => ({ ...member,
    delivery: { ...state.binding, runId, memberId: member.memberId, generation: `TEST-peer-${index}` } }));
  const source = { commandId: 'TEST-project-capture', configurationRevision: 'a'.repeat(64), members };
  const capture = { ...source, launchId: runId, members: members.map((member: Record<string, unknown>, index: number) => ({
    memberId: member.memberId, principalId: `agent:TEST-project-${index}`, delivery: member.delivery })) };
  state.members = members; state.runtimeCaptures = [capture];
  state.grants = members.map((member: Record<string, unknown>, index: number) => ({ memberName: member.name,
    principalId: capture.members[index].principalId, permissions: ['read', 'task.write', 'message.write', 'process.write'] }));
  const launch = { definition: { launchId: runId, capture: source, members: members.map((member: Record<string, unknown>) => {
    const { teamName: _name, ...binding } = member.delivery as Record<string, unknown>;
    return { memberId: member.memberId, binding, configurationDigest: 'b'.repeat(64) };
  }) } };
  await mkdir(join(directory, 'launches'), { recursive: true });
  await writeFile(join(directory, 'state.json'), JSON.stringify(state));
  await writeFile(join(directory, 'launches', digest(runId) + '.json'), JSON.stringify(launch));
  const executionOwner = Object.freeze({ binding: Object.freeze({ backendId: f.profile.owner.ownerId,
    teamId: selected.execution.teamId, teamName: selected.execution.teamName }), workspace: f.project });
  const originalExecution = await readFile(join(directory, 'state.json'), 'utf8');
  for (const [provider, index] of [['claude', 0], ['codex', 1]] as const)
    assert.equal(readMixedLiveMembershipIdentity(root, provider, undefined, executionOwner).principalId, capture.members[index].principalId);
  for (const field of ['backendId', 'teamId'] as const)
    assert.throws(() => readMixedLiveMembershipIdentity(root, 'claude', undefined,
      { ...executionOwner, binding: { ...executionOwner.binding, [field]: 'TEST-foreign' } }));
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'claude', undefined, { ...executionOwner, workspace: root }));
  assert.throws(() => readMixedLiveMembershipIdentity(root, 'claude', undefined,
    { ...executionOwner, binding: { ...executionOwner.binding, teamName: logical.teamName } }));
  assert.equal(await readFile(logicalPath, 'utf8'), originalLogical, 'logical definition has no runtime capture or reader mutation');
  assert.equal(await readFile(join(directory, 'state.json'), 'utf8'), originalExecution, 'execution proof is read-only');
});

// Known-shape canonical retained files exercise the TEST reader, never production admission/native effects.
async function notificationFiles(t: TestContext, teamName = mixedDesktopTeamName) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-desktop-backend-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'hoststore/teams', teamName, '.host-owner');
  for (const name of ['commands', 'task-plans', 'outbox'])
    await mkdir(join(directory, name), { recursive: true });
  const stateBinding = {
    backendId: 'TEST-owner',
    teamId: 'TEST-team',
    teamName,
  };
  const bindings = ['team-lead', 'bob', 'carol'].map((memberId) => ({
    backendId: 'TEST-owner',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId,
    generation: '1',
  }));
  const state = {
    binding: stateBinding,
    members: bindings.map((binding) => ({
      name: binding.memberId,
      memberId: binding.memberId,
      delivery: { ...binding, teamName },
    })),
  };
  const sources: Record<
    string,
    {
      text: string;
      input: Record<string, unknown>;
      outbox: Record<string, unknown>;
      session: Record<string, unknown>;
      path: string;
    }
  > = {};
  for (const binding of bindings) {
    const actor = binding.memberId,
      commandId = 'TEST-notice-' + actor;
    const messageId = effectId('TEST-notice-message', actor),
      id = effectId('TEST-notice-input', actor);
    const content =
      actor === 'team-lead'
        ? '**Board complete** — original TEST board'
        : 'New task assigned to you: original TEST ' + actor;
    const fingerprint = digest({ commandId, actor });
    const receipt = {
      binding: stateBinding,
      commandId,
      fingerprint,
      phase: 'completed',
      taskPlanVersion: 1,
      command: {
        operation: actor === 'team-lead' ? 'task.lifecycle' : 'task.assign',
        payload: actor === 'team-lead' ? { action: 'complete' } : { owner: actor },
      },
      taskRecipients: [{ name: actor, delivery: binding }],
    };
    await writeFile(
      join(directory, 'commands', digest(commandId) + '.json'),
      JSON.stringify(receipt)
    );
    await writeFile(
      join(directory, 'task-plans', digest(commandId) + '.json'),
      JSON.stringify({
        commandId,
        fingerprint,
        notifications: [{ member: actor, messageId, content }],
      })
    );
    const intent = { binding, deliveryId: id, inputId: id, messageId, content };
    const input = {
      intent,
      fingerprint: digest(intent),
      operationRef: effectId('TEST-operation', actor),
      phase: 'claimed',
      preparation: { prefix: 'TEST captured original prefix\n' },
    };
    const outbox = {
      binding: { ...binding, teamName },
      commandId,
      deliveryId: id,
      inputId: id,
      messageId,
      content,
      phase: 'admitted',
      runtimeReceipt: {
        binding,
        fingerprint: input.fingerprint,
        operationRef: input.operationRef,
        phase: 'admitted',
      },
    };
    await writeFile(join(directory, 'outbox', id + '.json'), JSON.stringify(outbox));
    const session = { binding, inputs: [input] };
    const namespace = join(root, 'hoststore/runtime-sessions', digest(actor));
    await mkdir(namespace, { recursive: true });
    const path = join(namespace, digest(binding) + '.json');
    await writeFile(path, JSON.stringify(session));
    sources[actor] = { text: input.preparation.prefix + content, input, outbox, session, path };
  }
  await writeFile(join(directory, 'state.json'), JSON.stringify(state));
  return {
    root,
    directory,
    state,
    bindings,
    sources,
    saveSession: async (actor: string) =>
      writeFile(sources[actor]!.path, JSON.stringify(sources[actor]!.session)),
  };
}
test('mixed task notices retain exact project execution and reject foreign owner, replay and traversal', async t => {
  const teamName = 'TEST-exact-project-execution';
  const f = await notificationFiles(t, teamName);
  for (const actor of ['team-lead', 'bob', 'carol'] as const) {
    const source = f.sources[actor]!;
    const reader = createMixedTaskNoticeReader(() => f.root, actor, () => teamName);
    const notice = reader(source.text);
    assert.ok(notice);
    assert.deepEqual(notice.binding, mixedBinding(source.session.binding));
    assert.equal(notice.inputId, source.outbox.inputId);
    assert.throws(() => reader(source.text), 'the exact original input cannot be replayed');
    assert.throws(() => createMixedTaskNoticeReader(() => f.root, actor)(source.text),
      'logical definition cannot substitute the project owner');
  }
  f.state.binding.teamName = 'TEST-foreign-owner';
  await writeFile(join(f.directory, 'state.json'), JSON.stringify(f.state));
  const text = f.sources.bob!.text;
  assert.throws(() => createMixedTaskNoticeReader(() => f.root, 'bob', () => teamName)(text));
  assert.throws(() => createMixedTaskNoticeReader(() => f.root, 'bob', () => '../TEST-foreign')(text));
});

const noticeProviders = [
  {
    provider: 'claude',
    actor: 'team-lead',
    one: 'NATIVE_TEAM_ONE',
    two: 'NATIVE_TEAM_TWO',
    context: claudeContext,
    route: '/v1/messages',
    start: startNativeTeamModel,
  },
  {
    provider: 'codex',
    actor: 'bob',
    one: 'CODEX_TEAM_ONE',
    two: 'CODEX_TEAM_TWO',
    context: codexContext,
    route: '/v1/responses',
    start: startCodexModel,
  },
  {
    provider: 'opencode',
    actor: 'carol',
    one: 'OPENCODE_TEAM_ONE',
    two: 'OPENCODE_TEAM_TWO',
    context: openCodeContext,
    route: '/v1/chat/completions',
    start: startOpenCodeModel,
  },
] as const;
function noticeRequest(
  selected: (typeof noticeProviders)[number],
  current: string,
  toolOutput?: string
) {
  const history = [
    { role: 'user', content: selected.one },
    { role: 'assistant', content: 'original prior business output' },
    { role: 'user', content: current },
  ];
  if (selected.provider === 'claude')
    return {
      model: 'TEST-model',
      system: selected.context,
      output_config: { effort: 'medium' },
      tools: [
        'task_create',
        'task_set_owner',
        'task_start',
        'task_add_comment',
        'task_complete',
        'message_send',
      ]
        .map((name) => ({ name: 'mcp__team__' + name }))
        .concat([{ name: 'Bash' }]),
      messages: [
        ...history,
        ...(toolOutput === undefined
          ? []
          : [
              {
                role: 'user',
                content: [
                  { type: 'tool_result', tool_use_id: 'TEST-prior-tool', content: toolOutput },
                ],
              },
            ]),
      ],
    };
  if (selected.provider === 'codex')
    return {
      model: 'TEST-model',
      instructions: selected.context,
      tools: [
        'task_create',
        'task_set_owner',
        'task_start',
        'task_add_comment',
        'task_complete',
        'message_send',
      ]
        .map((name) => ({ type: 'function', name: 'mcp__team__' + name }))
        .concat([{ type: 'function', name: 'exec_command' }]),
      input: [
        ...history,
        ...(toolOutput === undefined
          ? []
          : [{ type: 'function_call_output', call_id: 'TEST-prior-tool', output: toolOutput }]),
      ],
    };
  return {
    model: 'TEST-model',
    messages: [
      { role: 'system', content: selected.context },
      ...history,
      ...(toolOutput === undefined ? [] : [{ role: 'tool', content: toolOutput }]),
    ],
    tools: [
      'task_create',
      'task_set_owner',
      'task_start',
      'task_add_comment',
      'task_complete',
      'message_send',
    ]
      .map((name) => ({ type: 'function', function: { name: 'team_' + name } }))
      .concat([{ type: 'function', function: { name: 'bash' } }]),
  };
}
for (const selected of noticeProviders) {
  test(`${selected.provider} CURRENT receipt-bound notice cannot replay historical business; transport IDs and business cap remain exact`, async (t) => {
    const f = await notificationFiles(t),
      source = f.sources[selected.actor]!;
    source.outbox.phase = 'pending';
    delete source.outbox.runtimeReceipt;
    await writeFile(
      join(f.directory, 'outbox', String(source.outbox.inputId) + '.json'),
      JSON.stringify(source.outbox)
    );
    const model = await selected.start({
      mixedGroups: true,
      mixedTaskNotifications: createMixedTaskNoticeReader(() => f.root, selected.actor),
      principalId: () => 'TEST-principal',
    });
    t.after(() => model.close());
    const send = async (body: unknown) =>
      fetch(model.url + selected.route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const response = await send(noticeRequest(selected, source.text));
    assert.equal(response.status, 200);
    const wires = [await response.text()];
    assert.match(wires[0]!, /DONE_TEST_TASK_NOTICE/);
    assert.doesNotMatch(wires[0]!, /"type":"tool_use"|"type":"function_call"|"tool_calls"/);
    assert.equal(model.observations.length, 0);
    assert.equal(model.notificationObservations?.length, 1);
    assert.equal(model.notificationObservations![0]!.notice.inputId, source.outbox.inputId);
    const receipt = JSON.stringify({
      phase: 'completed',
      principalId: 'TEST-principal',
      effects: { taskId: 'TEST-task' },
    });
    for (let step = 0; step < 3; step++) {
      const result = await send(
        noticeRequest(selected, selected.two, step === 0 ? undefined : receipt)
      );
      assert.equal(result.status, 200);
      wires.push(await result.text());
    }
    assert.deepEqual(
      model.observations.map((value) => [value.turn, value.step]),
      [
        [selected.two, 0],
        [selected.two, 1],
        [selected.two, 2],
      ]
    );
    const ids = wires.map(
      (wire) =>
        /"id":"((?:msg_native_team_|TEST-codex-response-|TEST-opencode-response-)\d+)"/.exec(
          wire
        )?.[1]
    );
    assert.ok(ids.every(Boolean));
    assert.equal(
      new Set(ids).size,
      4,
      'each business/notice inference has its own transport response ID'
    );
    const duplicate = await send(noticeRequest(selected, selected.two, receipt));
    assert.equal(duplicate.status, 400);
    await duplicate.text();
    assert.equal(model.observations.length, 3);
    assert.equal(model.notificationObservations?.length, 1);
    assert.match(model.failures[0]!, /finite original business/);
  });
  test(`${selected.provider} refuses a duplicate or unbound CURRENT notice instead of falling back to old business`, async (t) => {
    const f = await notificationFiles(t),
      source = f.sources[selected.actor]!;
    for (const kind of ['duplicate', 'unbound'] as const) {
      const model = await selected.start({
        mixedGroups: true,
        mixedTaskNotifications: createMixedTaskNoticeReader(() => f.root, selected.actor),
        principalId: () => 'TEST-principal',
      });
      t.after(() => model.close());
      const send = (current: string) =>
        fetch(model.url + selected.route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(noticeRequest(selected, current)),
        });
      if (kind === 'duplicate') {
        const first = await send(source.text);
        assert.equal(first.status, 200);
        await first.text();
      }
      const result = await send(kind === 'duplicate' ? source.text : source.text + ' unbound');
      assert.equal(result.status, 400);
      await result.text();
      assert.equal(model.observations.length, 0);
      assert.equal(model.notificationObservations?.length, kind === 'duplicate' ? 1 : 0);
      assert.equal(model.failures.length, 1);
    }
  });
}

test('mixed terminal accounting rejects extra business and uses the explicitly qualified Bob restart generation', async (t) => {
  const f = await notificationFiles(t);
  const modelRows: Record<
    string,
    { notificationObservations: { notice: ObservedMixedTaskNotice; contextEffective: boolean }[] }
  > = {};
  for (const [actor, provider, turn] of [
    ['team-lead', 'claude', 'NATIVE_TEAM_ONE'],
    ['bob', 'codex', 'CODEX_TEAM_ONE'],
    ['carol', 'opencode', 'OPENCODE_TEAM_ONE'],
  ] as const) {
    const source = f.sources[actor]!,
      notice = createMixedTaskNoticeReader(() => f.root, actor)(source.text)!;
    modelRows[provider] = { notificationObservations: [{ notice, contextEffective: true }] };
    source.input.phase = 'terminal';
    source.input.terminal = 'succeeded';
    const binding = mixedBinding(source.session.binding),
      id = effectId('TEST-business', actor);
    const intent = { binding, inputId: id, deliveryId: id, messageId: id, content: turn };
    const input = {
      intent,
      fingerprint: digest(intent),
      operationRef: effectId('TEST-business-operation', actor),
      phase: 'terminal',
      terminal: 'succeeded',
    };
    (source.session.inputs as unknown[]).unshift(input);
    await writeFile(
      join(f.directory, 'outbox', id + '.json'),
      JSON.stringify({
        binding: { ...binding, teamName: mixedDesktopTeamName },
        commandId: id,
        inputId: id,
        deliveryId: id,
        messageId: id,
        content: turn,
        phase: 'admitted',
        runtimeReceipt: {
          binding,
          fingerprint: input.fingerprint,
          operationRef: input.operationRef,
        },
      })
    );
    await f.saveSession(actor);
  }
  const models = { ...modelRows, executionTeamName: () => mixedDesktopTeamName } as unknown as DesktopMixedModels,
    sessions = f.bindings.map((binding) => f.sources[binding.memberId]!.session);
  assert.equal(
    mixedInputAccounting(f.root, sessions, models, initialMixedBusinessTurns).ready,
    true
  );
  const pending = f.sources['team-lead']!.outbox,
    ack = pending.runtimeReceipt;
  pending.phase = 'pending';
  delete pending.runtimeReceipt;
  await writeFile(
    join(f.directory, 'outbox', String(pending.inputId) + '.json'),
    JSON.stringify(pending)
  );
  assert.equal(
    mixedInputAccounting(f.root, sessions, models, initialMixedBusinessTurns).ready,
    false,
    'terminal proof still requires the original admitted ACK'
  );
  pending.phase = 'admitted';
  pending.runtimeReceipt = ack;
  await writeFile(
    join(f.directory, 'outbox', String(pending.inputId) + '.json'),
    JSON.stringify(pending)
  );
  assert.equal(
    mixedInputAccounting(f.root, sessions, models, initialMixedBusinessTurns).ready,
    true
  );

  const lead = sessions[0]!,
    copy = structuredClone((lead.inputs as Record<string, unknown>[])[0]!);
  (lead.inputs as unknown[]).push(copy);
  assert.equal(
    mixedInputAccounting(f.root, sessions, models, initialMixedBusinessTurns).ready,
    false
  );
  (lead.inputs as unknown[]).pop();
  const originalBob = structuredClone(sessions[1]!);
  const originalOutbox = await readFile(
    join(f.directory, 'outbox', String(f.sources.bob!.outbox.inputId) + '.json')
  );
  const nextBinding = { ...f.bindings[1]!, generation: 'restart-TEST-original' },
    id = effectId('TEST-business-bob-restart');
  const intent = {
    binding: nextBinding,
    inputId: id,
    deliveryId: id,
    messageId: id,
    content: 'CODEX_TEAM_TWO',
  };
  const input = {
    intent,
    fingerprint: digest(intent),
    operationRef: effectId('TEST-operation-bob-restart'),
    phase: 'terminal',
    terminal: 'succeeded',
  };
  const currentBob = { binding: nextBinding, inputs: [input] };
  await writeFile(
    join(f.directory, 'outbox', id + '.json'),
    JSON.stringify({
      binding: { ...nextBinding, teamName: mixedDesktopTeamName },
      commandId: id,
      inputId: id,
      deliveryId: id,
      messageId: id,
      content: intent.content,
      phase: 'admitted',
      runtimeReceipt: {
        binding: nextBinding,
        fingerprint: input.fingerprint,
        operationRef: input.operationRef,
      },
    })
  );
  const current = [sessions[0]!, currentBob, sessions[2]!],
    turns = { ...initialMixedBusinessTurns, bob: ['CODEX_TEAM_TWO'] };
  assert.equal(
    mixedInputAccounting(f.root, current, models, turns).ready,
    false,
    'immutable original roster is not the current Restart generation'
  );
  assert.equal(
    mixedInputAccounting(f.root, current, models, turns, [
      f.bindings[0]!,
      nextBinding,
      f.bindings[2]!,
    ]).ready,
    true
  );
  assert.deepEqual(sessions[1], originalBob);
  assert.deepEqual(
    await readFile(join(f.directory, 'outbox', String(f.sources.bob!.outbox.inputId) + '.json')),
    originalOutbox
  );
});

async function anotherNotice(
  f: Awaited<ReturnType<typeof notificationFiles>>,
  actor: string,
  index: number
) {
  const source = f.sources[actor]!,
    commandId = 'TEST-notice-' + actor + '-' + index,
    id = effectId(commandId);
  const messageId = effectId('message', commandId),
    content = String(source.outbox.content) + ' ' + index;
  const fingerprint = digest({ commandId, actor });
  const receipt = JSON.parse(
    await readFile(join(f.directory, 'commands', digest('TEST-notice-' + actor) + '.json'), 'utf8')
  ) as Record<string, unknown>;
  await writeFile(
    join(f.directory, 'commands', digest(commandId) + '.json'),
    JSON.stringify({ ...receipt, commandId, fingerprint })
  );
  await writeFile(
    join(f.directory, 'task-plans', digest(commandId) + '.json'),
    JSON.stringify({
      commandId,
      fingerprint,
      notifications: [{ member: actor, messageId, content }],
    })
  );
  const intent = {
    ...(source.input.intent as Record<string, unknown>),
    binding: mixedBinding(source.session.binding),
    inputId: id,
    deliveryId: id,
    messageId,
    content,
  };
  const input: Record<string, unknown> = {
    ...source.input,
    intent,
    fingerprint: digest(intent),
    operationRef: effectId('operation', commandId),
    phase: 'claimed',
  };
  delete input.terminal;
  const outbox = {
    ...source.outbox,
    commandId,
    inputId: id,
    deliveryId: id,
    messageId,
    content,
    runtimeReceipt: {
      binding: intent.binding,
      fingerprint: input.fingerprint,
      operationRef: input.operationRef,
    },
  };
  await writeFile(join(f.directory, 'outbox', id + '.json'), JSON.stringify(outbox));
  (source.session.inputs as unknown[]).push(input);
  await f.saveSession(actor);
  return { input, text: 'TEST captured original prefix\n' + content };
}
test('Mixed inference capacity keeps independent model probes bounded without admitting a seventeenth notice', async (t) => {
  for (const selected of providers) {
    const f = await notificationFiles(t),
      actor = selected.provider === 'codex' ? 'bob' : 'carol';
    const specification = noticeProviders.find((value) => value.provider === selected.provider)!;
    const source = f.sources[actor]!,
      model = await selected.start({
        allowModelProbes: true,
        mixedGroups: true,
        mixedTaskNotifications: createMixedTaskNoticeReader(() => f.root, actor),
      });
    t.after(() => model.close());
    const send = (body: unknown) =>
      fetch(model.url + selected.route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    let current = { input: source.input, text: source.text };
    for (let index = 0; index < 16; index++) {
      const result = await send(noticeRequest(specification, current.text));
      assert.equal(result.status, 200);
      await result.text();
      current.input.phase = 'terminal';
      current.input.terminal = 'succeeded';
      await f.saveSession(actor);
      current = await anotherNotice(f, actor, index + 1);
    }
    assert.equal(model.notificationObservations?.length, 16);
    assert.equal(model.observations.length, 0);
    const probe = await send(selected.probe);
    assert.equal(probe.status, 200);
    await probe.text();
    assert.equal(model.probes.length, 1);
    const extra = await send(noticeRequest(specification, current.text));
    assert.equal(extra.status, 400);
    await extra.text();
    assert.equal(model.notificationObservations?.length, 16);
    assert.equal(model.failures.length, 1);
  }
});

test('Claude CURRENT notice accepts only complete reminder transport around the exact original input', async (t) => {
  const f = await notificationFiles(t),
    selected = noticeProviders[0],
    source = f.sources['team-lead']!;
  // Verbatim transport block retained in this run's actual Member SDK request.
  const reminder =
    '<system-reminder>\n<total_tokens>15000000 tokens left</total_tokens>\n</system-reminder>';
  const emptyReminder = '<system-reminder></system-reminder>';
  const repeated = emptyReminder + (' ' + emptyReminder).repeat(4096);
  const cases: { label: string; content: unknown; status: number }[] = [
    {
      label: 'actual leading SDK text block',
      status: 200,
      content: [
        { type: 'text', text: reminder + '\n' },
        { type: 'text', text: source.text },
      ],
    },
    {
      label: 'complete leading and trailing wrappers',
      status: 200,
      content: reminder + '\n\n' + source.text + '\n\n' + reminder,
    },
    {
      label: 'long complete wrapper sequences on both sides',
      status: 200,
      content: repeated + source.text + repeated,
    },
    {
      label: 'CodeQL repeated wrappers with a nonmatching tail',
      status: 400,
      content: repeated + ' UNKNOWN ' + source.text,
    },
    {
      label: 'ECMAScript Unicode transport whitespace',
      status: 200,
      content:
        '\u00a0\u2028' +
        emptyReminder +
        '\ufeff' +
        source.text +
        '\u2029' +
        emptyReminder +
        '\u3000',
    },
    {
      label: 'non-ECMAScript whitespace remains semantic',
      status: 400,
      content: '\u0085' + emptyReminder + source.text,
    },
    {
      label: 'nested reminder wrapper',
      status: 400,
      content: '<system-reminder>' + reminder + '</system-reminder>' + source.text,
    },
    {
      label: 'unknown prefix',
      status: 400,
      content: 'UNKNOWN\n' + reminder + '\n\n' + source.text,
    },
    {
      label: 'unknown suffix',
      status: 400,
      content: reminder + '\n\n' + source.text + '\nUNKNOWN',
    },
    {
      label: 'unknown text between wrappers',
      status: 400,
      content: reminder + '\nUNKNOWN\n' + reminder + '\n\n' + source.text,
    },
    {
      label: 'truncated wrapper',
      status: 400,
      content: '<system-reminder>unfinished\n' + source.text,
    },
    {
      label: 'duplicate canonical input',
      status: 400,
      content: reminder + '\n\n' + source.text + source.text,
    },
    { label: 'bare whitespace mutation', status: 400, content: '\n\n' + source.text + '\n' },
    {
      label: 'canonical prefix omitted',
      status: 400,
      content: reminder + '\n\n' + String((source.input.intent as Record<string, unknown>).content),
    },
  ];
  for (const { label, content, status } of cases) {
    const model = await startNativeTeamModel({
      mixedGroups: true,
      mixedTaskNotifications: createMixedTaskNoticeReader(() => f.root, 'team-lead'),
      principalId: () => 'TEST-principal',
    });
    try {
      const send = () =>
        fetch(model.url + selected.route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...noticeRequest(selected, source.text),
            messages: [
              { role: 'user', content: selected.one },
              { role: 'assistant', content: 'original prior business output' },
              { role: 'user', content },
            ],
          }),
        });
      const response = await send();
      assert.equal(response.status, status, label);
      const wire = await response.text();
      assert.equal(model.observations.length, 0, 'no historical business fallback');
      assert.equal(model.notificationObservations?.length, status === 200 ? 1 : 0);
      if (status === 200) {
        assert.match(wire, /DONE_TEST_TASK_NOTICE/);
        assert.doesNotMatch(wire, /"type":"tool_use"|"type":"function_call"|"tool_calls"/);
        assert.equal(model.notificationObservations![0]!.notice.inputId, source.outbox.inputId);
        const replay = await send();
        assert.equal(replay.status, 400, 'decorated original input cannot replay');
        await replay.text();
        assert.equal(model.notificationObservations?.length, 1);
        assert.match(model.failures[0]!, /notification inference is not replayed/);
      } else {
        assert.match(model.failures[0]!, /unrecognized CURRENT mixed input/);
      }
      assert.equal(model.failures.length, 1);
    } finally {
      await model.close();
    }
  }
});

const processFact = (pid: number, command: string, parentPid = 10) => ({
  pid,
  parentPid,
  groupId: pid,
  birth: `TEST-birth-${pid}`,
  command,
});
const host = processFact(10, '/TEST/node', 1);
const management = processFact(11, '/TEST/opencode');
const claude = processFact(12, '/TEST/claude');
const codex = processFact(13, '/TEST/codex');
const opencode = processFact(14, '/TEST/opencode');
const newCodex = processFact(15, '/TEST/codex');
const before = [management, claude, codex, opencode];
const after = [host, management, claude, newCodex, opencode];
const paths = { claude: '/TEST/claude', codex: '/TEST/codex', opencode: '/TEST/opencode' };
const managementCommand = '/TEST/opencode serve --hostname 127.0.0.1 --port 49358';
const commands = new Map([
  [11, managementCommand],
  [12, '/TEST/claude --input-format stream-json'],
  [13, '/TEST/codex app-server --listen stdio://'],
  [14, '/TEST/opencode serve --hostname 127.0.0.1 --port 49357'],
]);

test('Mixed separates the exact management endpoint without dropping any original child', () => {
  const selected = selectMixedProcessChildren(before, paths, managementCommand, commands);
  assert.deepEqual(selected.managementChildren, [management]);
  assert.deepEqual(selected.runtimeChildren, [claude, codex, opencode]);
  assert.throws(() => selectMixedProcessChildren(before, paths, managementCommand + '0', commands));
  assert.throws(() =>
    selectMixedProcessChildren(
      [...before, processFact(16, '/TEST/unknown')],
      paths,
      managementCommand,
      commands
    )
  );
  assert.throws(() =>
    selectMixedProcessChildren(
      before.filter((child) => child.pid !== 14),
      paths,
      managementCommand,
      commands
    )
  );
});

test('Mixed Restart conserves the management and both runtime peers while replacing exactly Bob', () => {
  const proof = assertMixedRestartProcessConservation(host, before, codex, after, paths.codex);
  assert.deepEqual(proof.peers, [management, claude, opencode]);
  assert.deepEqual(proof.newBobChild, newCodex);
  assert.deepEqual(proof.currentHost, host);
});

test('V2 Mixed separates both original metadata identities when all Bun arguments match', () => {
  const projectManagement = processFact(16, '/TEST/opencode');
  const v2Before = [...before, projectManagement];
  const equalCommands = new Map(commands);
  for (const child of [management, opencode, projectManagement])
    equalCommands.set(child.pid, '/TEST/opencode --no-env-file --no-install embedded-child.js');
  const original = [management, projectManagement];
  const selected = selectMixedProcessChildren(v2Before, paths, original, equalCommands);
  assert.deepEqual(selected.managementChildren, original);
  assert.deepEqual(selected.runtimeChildren, [claude, codex, opencode]);
  for (const stale of [{ ...projectManagement, birth: 'TEST-reused-PID' },
    { ...projectManagement, parentPid: 99 }, { ...projectManagement, groupId: 99 }])
    assert.throws(() => selectMixedProcessChildren(v2Before, paths, [management, stale], equalCommands));
  assert.throws(() => selectMixedProcessChildren(v2Before, paths, [management, management], equalCommands));
  assert.throws(() => selectMixedProcessChildren(before, paths, original, equalCommands));
  assert.throws(() => selectMixedProcessChildren([...v2Before, processFact(17, '/TEST/opencode')], paths, original, equalCommands));
});

test('Mixed Restart refuses old Bob, peer PID reuse, Host replacement and unexplained child changes', () => {
  for (const changed of [
    [host, ...before],
    after.map((child) =>
      child.pid === management.pid ? { ...child, birth: 'TEST-reused-PID' } : child
    ),
    after.map((child) =>
      child.pid === host.pid ? { ...child, birth: 'TEST-replaced-Host' } : child
    ),
    after.filter((child) => child.pid !== opencode.pid),
    [...after, processFact(16, '/TEST/unknown')],
    after.map((child) =>
      child.pid === newCodex.pid ? { ...child, command: '/TEST/other' } : child
    ),
  ])
    assert.throws(() =>
      assertMixedRestartProcessConservation(host, before, codex, changed, paths.codex)
    );
});


test('mixed saved settings compare disabled overrides and refuse enabled or invalid values', () => {
  const workspace = '/TEST/workspace';
  const model = 'test-local/TEST-model';
  const state = {
    savedSettings: {
      cwd: workspace, prompt: 'NATIVE_TEAM_ONE', model: 'claude-opus-4-6',
      effort: 'medium', fastMode: 'off', limitContext: true, skipPermissions: true,
      syncModelsWithLead: false, description: mixedDescription, color: 'blue',
    },
    members: mixedConfiguredMembers.map(({ name, ...settings }) => ({
      name, settings: name === 'carol' ? { ...settings, model } : settings,
    })),
  };
  const withOverride = (value: unknown) => ({
    ...state, savedSettings: { ...state.savedSettings, allowExperimentalLocalModels: value },
  });
  assert.deepEqual(
    assertMixedSavedSettings(withOverride(false), workspace, model),
    assertMixedSavedSettings(state, workspace, model)
  );
  for (const invalid of [true, null, 0, 'false'])
    assert.throws(() => assertMixedSavedSettings(withOverride(invalid), workspace, model),
      /original experimental override remains disabled/);
});


test('mixed project launch checks manual permission default before one explicit enable', async () => {
  const selector = '[role="dialog"] #dialog-skip-permissions';
  let state = 'unchecked', clicks = 0;
  const controls = {
    async waitRead(expression: string) {
      const document = {
        querySelector: (query: string) => {
          assert.equal(query, selector);
          return { getAttribute: (name: string) => {
            assert.equal(name, 'data-state');
            return state;
          } };
        },
      };
      assert.equal(new Function('document', 'return ' + expression)(document), true);
    },
    async scrollTo(query: string) { assert.equal(query, selector); },
    async click(query: string) {
      assert.equal(query, selector);
      assert.equal(state, 'unchecked');
      clicks++;
      state = 'checked';
    },
  } as unknown as Parameters<typeof observeMixedProjectLaunchPermissions>[0];
  assert.deepEqual(await observeMixedProjectLaunchPermissions(controls, false),
    { initiallyChecked: false, checkedBeforeSubmit: false });
  assert.equal(clicks, 0);
  assert.deepEqual(await observeMixedProjectLaunchPermissions(controls, true),
    { initiallyChecked: false, checkedBeforeSubmit: true });
  assert.equal(clicks, 1);
  await assert.rejects(observeMixedProjectLaunchPermissions(controls, true));
  assert.equal(clicks, 1);
});

test('mixed allocation uses the captured opening clock even when the observer sees it late', () => {
  const binding = { backendId: 'TEST-host', teamId: 'TEST-team', runId: 'TEST-launch',
    memberId: 'TEST-carol', generation: 'TEST-generation' };
  const sourceId = runtimeDigest(binding);
  const openedAt = Date.parse('2026-12-27T09:12:30.510Z');
  const opening = { sequence: 1, eventId: sourceId + ':1', observedAt: new Date(openedAt).toISOString(),
    data: { kind: 'state', state: { phase: 'opening', custody: 'unknown' } } };
  const later = { sequence: 2, eventId: sourceId + ':2', observedAt: new Date(openedAt + 88_000).toISOString(),
    data: { kind: 'state', state: { phase: 'opening', custody: 'unknown' } } };
  assert.equal(mixedRuntimeOpeningDeadline({ binding, events: [opening, later] }, binding, sourceId, 120_000),
    openedAt + 120_000);
  assert.equal(mixedRuntimeOpeningDeadline({ binding, events: [later] }, binding, sourceId, 120_000), undefined);
  assert.equal(mixedRuntimeOpeningDeadline({ binding: { ...binding, generation: 'TEST-other' }, events: [opening] },
    binding, sourceId, 120_000), undefined);
});

test('a mixed V2 Team gives its live roster requests the product Host request budget', () => {
  const original = { env: { HOME: '/TEST-home', LEGACY_AGENT_HOST_PROFILE_SHA256: 'old' }, requestTimeoutMs: 60_000 };
  assert.deepEqual(mixedOwnerClientProfile(original, 'new', true), {
    env: { HOME: '/TEST-home', LEGACY_AGENT_HOST_PROFILE_SHA256: 'new' },
    requestTimeoutMs: MIXED_OPENCODE_V2_REQUEST_MS,
  });
  assert.equal(MIXED_OPENCODE_V2_REQUEST_MS, 300_000);
  const v1 = mixedOwnerClientProfile(original, 'new', false);
  assert.deepEqual(v1, { env: { HOME: '/TEST-home', LEGACY_AGENT_HOST_PROFILE_SHA256: 'new' } });
  assert.equal(Object.hasOwn(v1, 'requestTimeoutMs'), false, 'V1 keeps the original TEST client budget');
  assert.equal(original.requestTimeoutMs, 60_000);
});
