/** TEST-only native model probe through the existing Host management journal. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

import { fileHash, startHost, tick } from './fixtures/native-host.ts';
import { createPassiveNativeDiagnosticCapture, projectOriginalHostCpuFailure, readOriginalHostCpuProfile } from './fixtures/native-opencode-team/passive-diagnostics.ts';
import { assertNativeV1Build, buildNativeV1Host } from './opencode-v1-version-source.ts';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { ProviderManagementCatalog, ProviderModelProbeSnapshot } from '../dist/management/contracts.js';
import type { RuntimeSourceGrant, RuntimeSourcePublication, RuntimeSourceSummary } from '../dist/composition/runtimeSourceContracts.js';

const value = <T>(result: Record<string, unknown>): T => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value as T;
};
test(
  'native 2.1.4 no-tool model probe, cancellation and cold lookup share the original management receipts',
  {
    skip: process.env.OPENCODE_V2_MODEL_PROBE_GO !== '1',
    timeout: 240000,
  },
  async () => {
    const startedAt = performance.now();
    type ConfigurationPhase = 'host-handshake' | 'global-legacy-refusal'
      | `${'global' | 'project'}-${'current' | 'refresh' | 'replay' | 'readback'}`;
    const configurationPhases: { phase: ConfigurationPhase; startedMs: number; elapsedMs: number | null;
      outcome: 'pending' | 'fulfilled' | 'rejected' | 'threw' }[] = [];
    // Passive original RPC observation; never retain requests, replies or error text.
    const observeConfiguration = <T>(phase: ConfigurationPhase, call: () => Promise<T>): Promise<T> => {
      const began = performance.now();
      const row: typeof configurationPhases[number] = {
        phase, startedMs: Math.max(0, Math.round(began - startedAt)), elapsedMs: null, outcome: 'pending',
      };
      if (configurationPhases.length < 12) configurationPhases.push(row);
      const finish = (outcome: 'fulfilled' | 'rejected' | 'threw') => {
        try { row.elapsedMs = Math.max(0, Math.round(performance.now() - began)); row.outcome = outcome; }
        catch { /* Observation cannot replace the original RPC settlement. */ }
      };
      try {
        const original = call();
        void original.then(() => finish('fulfilled'), () => finish('rejected'));
        return original;
      } catch (error) { finish('threw'); throw error; }
    };
    assert.equal(process.platform, 'linux');
    assert.equal(process.arch, 'x64');
    assert.equal(process.version, 'v24.21.0');
    const repo = resolve(import.meta.dirname, '../../..'),
      pkg = join(repo, 'packages/legacy-agent-host');
    const node = await realpath(process.execPath),
      entry = join(pkg, 'dist/cli.js');
    const bun = await realpath(process.env.OPENCODE_V2_EMBEDDED_BUN!);
    const engine = await realpath(process.env.OPENCODE_V2_EMBEDDED_GRAPH!);
    const receiptPath = process.env.OPENCODE_V2_MODEL_PROBE_RECEIPT!;
    assert.ok(receiptPath?.startsWith('/'));
    const sourceHead = process.env.OPENCODE_V2_TEST_SOURCE_HEAD!;
    // Reuse the exact Host source boundary; qualification cannot execute stale
    // output or attribute uncommitted adapter/harness changes to another HEAD.
    const build = await buildNativeV1Host(repo, sourceHead);
    const { runtimeSourceFamilyAddress } = await import('../dist/composition/runtimeSourceContracts.js');
    const digests = {
      node: await fileHash(node),
      bun: await fileHash(bun),
      manifest: await fileHash(join(engine, 'opencode-v2-engine-manifest.json')),
      hostSource: build.hostSourceDigest,
      hostDist: build.hostDistDigest,
      provider: build.providerDigest,
    };
    assert.equal(digests.manifest, process.env.OPENCODE_V2_EMBEDDED_MANIFEST_SHA256);
    const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-native-v2-model-probe-')));
    const requests: { tools: number; promptMatched: boolean; model: string; effort?: string; configScope: string }[] = [];
    const gates: (() => void)[] = [];
    const failures: string[] = [];
    const nativePids: number[] = [];
    const steps: string[] = [];
    const hosts: ReturnType<ReturnType<typeof startHost>['facts']>[] = [];
    const passive = createPassiveNativeDiagnosticCapture(
      createHash('sha256').update(JSON.stringify('TEST-original')).digest('hex'));
    let hostEpoch = 0;
    let host: ReturnType<typeof startHost> | undefined;
    let originalProfiledHost: ReturnType<typeof startHost> | undefined;
    let configurationCapture: { scope: 'global' | 'project';
      stage: 'current' | 'refresh' | 'refresh-replay' | 'currentness' | 'complete' } | null = null;
    let originalFailure: unknown,
      passed = false,
      cleanup = false;
    const cleanupErrors: unknown[] = [];
    let unknownProbeCancelled = false, catalogAttempted = false, catalogCompleted = false;
    let catalogPhase: 'not-started' | 'first-call' | 'first-assertions' | 'repeat-call' | 'complete' = 'not-started';
    let catalogReply = 'unavailable';
    const catalogCode = (reply: Record<string, unknown>): string => reply.ok === true ? 'ok'
      : typeof reply.code === 'string' && ['held', 'conflict', 'invalid', 'busy', 'forbidden', 'not_found'].includes(reply.code)
        ? reply.code : 'unknown';
    const selectedRuntimeEndpoint = createServer((_request, response) => {
      failures.push('TEST_catalog_used_selected_runtime_endpoint');
      response.writeHead(409); response.end();
    });
    const model = createServer((request, response) => {
      void (async () => {
        assert.equal(request.method, 'POST');
        assert.equal(request.url, '/v1/chat/completions');
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of request) {
          const data = Buffer.from(chunk as Uint8Array);
          bytes += data.length;
          assert.ok(bytes <= 1024 * 1024);
          chunks.push(data);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        const expectedModel = requests.length === 0 ? 'TEST-model' : 'TEST-model-B';
        const expectedEffort = requests.length === 0 ? undefined : 'high';
        const configScope = requests.length === 0 ? 'global' : 'project';
        assert.equal(body.model, expectedModel);
        assert.equal(body.reasoning_effort, expectedEffort);
        assert.equal(body.test_config_scope, configScope);
        assert.equal(request.headers['x-test-config-scope'], configScope);
        assert.equal(request.headers.authorization, 'Bearer TEST-LOCALHOST-ONLY');
        assert.ok(
          body.tools === undefined || (Array.isArray(body.tools) && body.tools.length === 0),
          'the actual native inference request must advertise zero tools'
        );
        const promptMatched = JSON.stringify(body.messages).includes(
          'Reply only OK. Do not use tools, access files or run commands.'
        );
        assert.equal(promptMatched, true);
        assert.ok(requests.length < 3, 'no native inference replay');
        let release!: () => void;
        const gate = new Promise<void>((done) => {
          release = done;
        });
        gates.push(release);
        response.once('close', release);
        requests.push({ tools: 0, promptMatched, model: expectedModel, configScope,
          ...(expectedEffort ? { effort: expectedEffort } : {}) });
        await gate;
        if (response.destroyed) return;
        const event = (delta: Record<string, unknown>, finish: string | null) => ({
          id: 'TEST-native-v2-probe-reply',
          object: 'chat.completion.chunk',
          created: 1700000000,
          model: expectedModel,
          choices: [{ index: 0, delta, finish_reason: finish }],
        });
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(
          `data: ${JSON.stringify(event({ role: 'assistant', content: 'OK' }, null))}\n\n`
        );
        response.write(`data: ${JSON.stringify(event({}, 'stop'))}\n\n`);
        response.end('data: [DONE]\n\n');
      })().catch(() => {
        failures.push('TEST_native_model_request_refused');
        if (!response.headersSent) response.writeHead(400);
        response.end('TEST native model request refused');
      });
    });
    try {
      for (const name of ['workspace', 'home', 'config', 'data', 'cache', 'tmp', 'store'])
        await mkdir(join(root, name), { mode: 0o700 });
      await new Promise<void>((done) => model.listen(0, '127.0.0.1', done));
      const address = model.address();
      assert.ok(address && typeof address !== 'string');
      await new Promise<void>(done => selectedRuntimeEndpoint.listen(0, '127.0.0.1', done));
      const selectedAddress = selectedRuntimeEndpoint.address();
      assert.ok(selectedAddress && typeof selectedAddress !== 'string');
      const profile: TeamHostProfile = {
        schemaVersion: 1,
        principalId: 'TEST-human',
        teams: [],
        owner: {
          ownerId: 'TEST-model-probe-owner',
          revision: 'TEST-owner-v1',
          profileId: 'TEST-host',
          storageRoot: join(root, 'store'),
          protocolVersion: 1,
          buildId: 'TEST-native-v2-model-probe',
          nodeSha256: digests.node,
          hostEntrySha256: await fileHash(entry),
        },
        management: [
          {
            provider: 'opencode',
            profileId: 'TEST-management',
            configRevision: 'TEST-config',
            nativeGeneration: 'v2',
            protocolRevision: '2.1.4',
            accountBinding: 'TEST-account',
            cwd: join(root, 'workspace'),
            executable: { path: bun, sha256: digests.bun },
            endpoint: `http://127.0.0.1:${selectedAddress.port}`,
            timeoutMs: 30000,
            modelProbeTimeoutMs: 60000,
            nativeModel: { providerId: 'TEST-local', modelId: 'TEST-model' },
            environment: {
              HOME: join(root, 'home'),
              USERPROFILE: join(root, 'home'),
              TMPDIR: join(root, 'tmp'),
              XDG_CONFIG_HOME: join(root, 'config'),
              XDG_DATA_HOME: join(root, 'data'),
              XDG_CACHE_HOME: join(root, 'cache'),
              PATH: `${dirname(node)}:/usr/bin:/bin`,
              NO_COLOR: '1',
            },
            embedded: {
              version: '2.1.4',
              platform: 'linux',
              arch: 'x64',
              directory: engine,
              manifestSha256: digests.manifest,
              externalDirectory: 'deny',
            },
          },
        ],
      };
      const globalDirectory = join(root, 'home/.config/opencode');
      await mkdir(globalDirectory, { recursive: true, mode: 0o700 });
      const globalConfig = join(root, 'TEST-global-native-config.json');
      const absoluteKey = join(root, 'TEST-manual-absolute.key');
      await writeFile(absoluteKey, 'TEST-', { mode: 0o600 });
      await writeFile(join(root, 'home/TEST-manual-home.key'), 'LOCALHOST-', { mode: 0o600 });
      await writeFile(join(globalDirectory, 'TEST-manual-relative.key'), 'ONLY', { mode: 0o600 });
      await writeFile(globalConfig, JSON.stringify({
        model: 'TEST-local/TEST-model', provider: { 'TEST-local': {
          npm: '@ai-sdk/openai-compatible',
          options: { baseURL: `http://127.0.0.1:${address.port}/v1`,
            apiKey: '{file:' + absoluteKey + '}{file:~/TEST-manual-home.key}{file:TEST-manual-relative.key}' },
          models: Object.fromEntries(['TEST-model', 'TEST-model-B'].map(id => [id, {
            name: id, limit: { context: 200000, output: 128 },
            capabilities: { tools: true, input: ['text'], output: ['text'] },
            headers: { 'x-test-config-scope': 'global' }, body: { test_config_scope: 'global' },
            ...(id.endsWith('-B') ? { variants: [{ id: 'high', body: { reasoning_effort: 'high' } }] } : {}),
          }])),
        } },
      }), { mode: 0o600 });
      await symlink(globalConfig, join(globalDirectory, 'opencode.json'));
      const projectConfig = join(root, 'workspace/opencode.jsonc');
      const credentialDirectory = join(globalDirectory, 'agent-teams-credentials');
      await mkdir(credentialDirectory, { mode: 0o700 });
      const filename = 'TEST-local-' + createHash('sha256').update(projectConfig).digest('hex').slice(0, 16) + '.key';
      await writeFile(join(credentialDirectory, filename), 'TEST-LOCALHOST-ONLY', { mode: 0o600 });
      await writeFile(projectConfig, JSON.stringify({
        model: 'TEST-local/TEST-model-B#high', provider: { 'TEST-local': {
          options: { apiKey: '{file:~/.config/opencode/agent-teams-credentials/' + filename + '}' }, models: {
          'TEST-model-B': { limit: { context: 64000, output: 96 },
            headers: { 'x-test-config-scope': 'project' }, body: { test_config_scope: 'project' } },
        } } },
      }), { mode: 0o600 });
      await mkdir(join(root, 'data/opencode'), { mode: 0o700 });
      await writeFile(join(root, 'data/opencode/auth.json'), JSON.stringify({
        'TEST-unrelated': { type: 'api', key: 'TEST-UNSELECTED-ONLY' },
      }), { mode: 0o600 });
      const profilePath = join(root, 'profile.json');
      await writeFile(profilePath, JSON.stringify(profile), { mode: 0o600 });
      const profileHash = await fileHash(profilePath);
      const start = () => {
        const epoch = ++hostEpoch;
        return startHost({ node, entry, root, profile: profilePath, profileHash,
          ...(epoch === 1 ? { testCpuProfile: true as const, testCpuProfileIntervalUs: 50_000 as const } : {}),
          testImports: [new URL('./fixtures/native-opencode-team/passive-diagnostics.ts', import.meta.url).href],
          onDiagnostic: (chunk: Buffer) => passive.accept(chunk, epoch) });
      };
      host = start();
      originalProfiledHost = host;
      await observeConfiguration('host-handshake', () => host!.rpc('host.handshake', { protocolVersion: 1 }));
      const capture = async (scope: 'global' | 'project') => {
        configurationCapture = { scope, stage: 'current' };
        const observe = <T>(step: 'current' | 'refresh' | 'replay' | 'readback', call: () => Promise<T>) =>
          observeConfiguration(`${scope}-${step}`, call);
        const seed = profile.management?.[0];
        assert.ok(seed && seed.provider === 'opencode');
        const placement = {
          contextId: 'TEST-context',
          projectPath: scope === 'global' ? null : join(root, 'workspace'),
        };
        const { sourceId } = runtimeSourceFamilyAddress(
          {
            version: 1,
            kind: 'host-profile',
            owner: {
              ownerId: profile.owner.ownerId,
              profileId: profile.owner.profileId,
              storageRoot: profile.owner.storageRoot,
            },
            slot: { runtimeId: 'opencode', managementSlot: 0, profileId: seed.profileId },
          },
          placement
        );
        const grant: RuntimeSourceGrant = {
          targetId: sourceId,
          ownerId: profile.owner.ownerId, ownerRevision: profile.owner.revision,
          ...placement,
          runtimeId: 'opencode', profileId: seed.profileId, configRevision: seed.configRevision,
          teamScopes: [],
          sourceAuthority: { version: 1, kind: 'host-profile' },
        };
        if (scope === 'global') {
          const { sourceAuthority: _authority, ...legacyGrant } = grant;
          assert.deepEqual(
            await observeConfiguration('global-legacy-refusal', () => host!.rpc('runtime.source.current', {
              grant: { ...legacyGrant, targetId: 'a'.repeat(64) },
            })),
            { ok: false, code: 'held' }
          );
        }
        const before = value<RuntimeSourceSummary>(await observe('current', () => host!.rpc('runtime.source.current', { grant })));
        const command = { grant, commandId: `TEST-${scope}-configuration`, expectedRevision: before.revision };
        configurationCapture.stage = 'refresh';
        const result = value<RuntimeSourcePublication>(await observe('refresh', () => host!.rpc('runtime.source.refreshConfiguration', command)));
        assert.equal(result.phase, 'published');
        configurationCapture.stage = 'refresh-replay';
        assert.deepEqual(value(await observe('replay', () => host!.rpc('runtime.source.refreshConfiguration', command))), result);
        configurationCapture.stage = 'currentness';
        assert.equal(value<RuntimeSourceSummary>(await observe('readback', () => host!.rpc('runtime.source.current', { grant }))).configurationCurrent, true);
        configurationCapture.stage = 'complete';
        return result.selection!;
      };
      const global = await capture('global'), project = await capture('project');
      assert.ok(!(await readFile(join(root, 'store/runtime-sources/index.json'), 'utf8')).includes('TEST-LOCALHOST-ONLY'));
      const base = {
        profileId: project.profileId,
        configRevision: project.configRevision,
        providerId: 'TEST-local',
        modelId: 'TEST-local/TEST-model',
      };
      const wait = async (check: () => Promise<boolean>) => {
        const deadline = Date.now() + 75000;
        do {
          assert.deepEqual(failures, []);
          if (await check()) return;
          await tick();
        } while (Date.now() < deadline);
        throw Error('TEST native model probe did not settle');
      };
      const cases = [
        { commandId: 'TEST-original', cancel: false, modelId: base.modelId,
          profileId: global.profileId, configRevision: global.configRevision },
        { commandId: 'TEST-selected-B', cancel: false, modelId: 'TEST-local/TEST-model-B', effort: 'high' as const },
        { commandId: 'TEST-cancelled', cancel: true, modelId: 'TEST-local/TEST-model-B', effort: 'high' as const },
      ];
      let expectedRequests = 0;
      for (const { cancel, ...choice } of cases) {
        const { commandId } = choice;
        const request = { ...base, ...choice };
        const lookup = {
          commandId,
          profileId: request.profileId,
          configRevision: request.configRevision,
        };
        expectedRequests++;
        assert.equal(
          value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.start', request))
            .phase,
          'running'
        );
        assert.equal(
          value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.start', request))
            .phase,
          'running'
        );
        await wait(async () => {
          if (requests.length === expectedRequests) return true;
          const state = value<ProviderModelProbeSnapshot>(
            await host!.rpc('management.probe.read', lookup)
          );
          assert.equal(state.phase, 'running', JSON.stringify(state));
          return false;
        });
        const pid: number | undefined = host.facts().pid;
        assert.ok(pid);
        // Some Linux kernels omit /proc/<pid>/task/<tid>/children. This is a
        // read-only proof, never a PID-adoption or cleanup mechanism.
        const children: number[] = [];
        for (const candidate of (await readdir('/proc')).filter((name) => /^\d+$/.test(name))) {
          const stat = await readFile(`/proc/${candidate}/stat`, 'utf8').catch(() => undefined);
          if (!stat) continue;
          const fields = stat
            .slice(stat.lastIndexOf(') ') + 2)
            .trim()
            .split(/\s+/);
          if (Number(fields[1]) === pid && fields[0] !== 'Z') children.push(Number(candidate));
        }
        assert.equal(children.length, 1, 'the existing Host owns exactly one embedded probe child');
        nativePids.push(children[0]!);
        assert.equal(await fileHash(`/proc/${children[0]}/exe`), digests.bun);
        if (cancel) {
          const cancelled: ProviderModelProbeSnapshot = value(
            await host.rpc('management.probe.cancel', lookup)
          );
          assert.equal(cancelled.phase, 'cancelled');
          assert.equal(cancelled.ok, false);
        } else {
          gates[expectedRequests - 1]!();
          await wait(
            async () =>
              value<ProviderModelProbeSnapshot>(await host!.rpc('management.probe.read', lookup))
                .phase !== 'running'
          );
          const result: ProviderModelProbeSnapshot = value(
            await host.rpc('management.probe.read', lookup)
          );
          assert.equal(result.phase, 'completed', JSON.stringify(result));
          assert.equal(result.ok, true);
        }
        assert.throws(() => process.kill(-children[0]!, 0), { code: 'ESRCH' });
        assert.deepEqual(await readdir(join(root, 'config')), []);
        // Native account storage may initialize its normal opencode directory.
        // The finite probe removes only its own database/config namespaces.
        assert.deepEqual(
          (await readdir(join(root, 'data'))).filter((name) =>
            name.startsWith('agent-teams-v2-probe-')
          ),
          []
        );
        const replay: ProviderModelProbeSnapshot = value(
          await host.rpc('management.probe.start', request)
        );
        assert.equal(replay.phase, cancel ? 'cancelled' : 'completed');
        assert.equal(replay.ok, !cancel);
        assert.equal(requests.length, expectedRequests);
        steps.push(
          cancel
            ? 'original_probe_cancelled_and_owned_child_gone_no_replay'
            : commandId === 'TEST-original'
              ? 'actual_native_no_tool_request_completed_once_and_owned_child_gone'
              : 'selected_model_B_declared_high_variant_observed_in_native_request'
        );
      }
      const refused = { ...base, commandId: 'TEST-unknown-variant',
        modelId: 'TEST-local/TEST-model-B', effort: 'max' as const };
      const refusedLookup = { commandId: refused.commandId,
        profileId: base.profileId, configRevision: base.configRevision };
      assert.equal(value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.start', refused)).phase, 'running');
      await wait(async () => value<ProviderModelProbeSnapshot>(await host!.rpc('management.probe.read', refusedLookup)).phase !== 'running');
      assert.equal(value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.read', refusedLookup)).ok, false);
      assert.equal(requests.length, 3, 'unlisted native variant is refused before session input');
      assert.equal(value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.cancel', refusedLookup)).phase, 'cancelled');
      unknownProbeCancelled = true;
      steps.push('unlisted_variant_refused_without_model_request_and_owned_cleanup_confirmed');
      const catalogInput = { profileId: base.profileId, configRevision: base.configRevision,
        providerId: base.providerId };
      catalogAttempted = true; catalogPhase = 'first-call';
      const firstCatalogReply = await host.rpc('management.catalog', catalogInput);
      catalogCompleted = true;
      catalogReply = catalogCode(firstCatalogReply);
      const catalog = value<ProviderManagementCatalog>(firstCatalogReply);
      catalogPhase = 'first-assertions';
      assert.deepEqual(catalog.runtime, { generation: 'v2', version: '2.1.4' });
      assert.equal(catalog.configuredDefaultModelId, 'TEST-local/TEST-model-B');
      assert.equal(catalog.providers.length, 1);
      assert.deepEqual(catalog.providers[0]!.models, ['TEST-model', 'TEST-model-B'].map(modelId => ({
        modelId, displayName: modelId, contextTokens: modelId.endsWith('-B') ? 64000 : 200000,
        outputTokens: modelId.endsWith('-B') ? 96 : 128,
        free: null, declaredInputModalities: ['text'],
        variants: modelId.endsWith('-B') ? ['high'] : ['low', 'medium', 'high'],
      })));
      assert.equal(catalog.providers[0]!.connected, false, 'read-only inventory does not certify credentials');
      assert.equal(catalog.providers[0]!.configuredAuthless, true, 'captured loopback route requires a separate model probe');
      assert.deepEqual(catalog.providers[0]!.authMethods, ['api']);
      assert.ok(!JSON.stringify(catalog).includes('TEST-LOCALHOST-ONLY'));
      catalogPhase = 'repeat-call'; catalogReply = 'unavailable';
      const repeatedCatalogReply = await host.rpc('management.catalog', catalogInput);
      catalogReply = catalogCode(repeatedCatalogReply);
      assert.deepEqual(value(repeatedCatalogReply), catalog);
      catalogPhase = 'complete';
      assert.equal(requests.length, 3, 'metadata reads do not execute a model request');
      steps.push('published_global_and_project_sources_reached_native_body_headers_limits_and_default');
      const metadataChildren: number[] = [];
      for (const candidate of (await readdir('/proc')).filter(name => /^\d+$/.test(name))) {
        const stat = await readFile(`/proc/${candidate}/stat`, 'utf8').catch(() => undefined);
        if (!stat) continue;
        const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/);
        if (Number(fields[1]) === host.facts().pid && fields[0] !== 'Z') metadataChildren.push(Number(candidate));
      }
      assert.equal(metadataChildren.length, 1, 'repeated native catalog reads retain one original metadata child');
      nativePids.push(metadataChildren[0]!);
      assert.equal(await fileHash(`/proc/${metadataChildren[0]}/exe`), digests.bun);
      steps.push('native_read_only_catalog_reused_original_child_without_model_request');
      await host.close();
      assert.throws(() => process.kill(-metadataChildren[0]!, 0), { code: 'ESRCH' });
      assert.equal(selectedRuntimeEndpoint.listening, true, 'metadata never adopts or stops the selected runtime endpoint');
      hosts.push(host.facts());
      host = undefined;
      await assertNativeV1Build(repo, sourceHead, build);
      host = start();
      await host.rpc('host.handshake', { protocolVersion: 1 });
      for (const { cancel, ...choice } of cases) {
        const result: ProviderModelProbeSnapshot = value(
          await host.rpc('management.probe.start', { ...base, ...choice })
        );
        assert.equal(result.phase, cancel ? 'cancelled' : 'completed');
        assert.equal(result.ok, !cancel);
      }
      assert.equal(value<ProviderModelProbeSnapshot>(await host.rpc('management.probe.start', refused)).phase, 'cancelled');
      assert.equal(requests.length, 3);
      assert.deepEqual(failures, []);
      await host.close();
      hosts.push(host.facts());
      host = undefined;
      assert.ok(
        hosts.every((row) => row.exitCode === 0 && row.signalCode === null && row.stdoutValid)
      );
      steps.push('cold_original_management_receipts_returned_without_new_native_inference');
      await assertNativeV1Build(repo, sourceHead, build);
      passed = true;
    } catch (error) {
      originalFailure = error;
    } finally {
      if (host)
        try {
          await host.close();
        } catch (error) {
          cleanupErrors.push(error);
        } finally {
          // A failed cleanup must retain the original exit/signal evidence too.
          // Do not replace the failure with a successful receipt or a fresh Host.
          hosts.push(host.facts());
          host = undefined;
        }
      for (const release of gates) release();
      model.closeAllConnections();
      await new Promise<void>((done) => model.close(() => done()));
      selectedRuntimeEndpoint.closeAllConnections();
      await new Promise<void>(done => selectedRuntimeEndpoint.close(() => done()));
      for (const pid of nativePids)
        try {
          assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
        } catch (error) {
          cleanupErrors.push(error);
        }
      if (failures.length) originalFailure ??= Error('TEST native model request refused');
      cleanup = cleanupErrors.length === 0;
      const originalHostCpu = await readOriginalHostCpuProfile(originalProfiledHost?.testCpuProfilePath,
        originalProfiledHost !== undefined &&
        (originalProfiledHost.child.exitCode !== null || originalProfiledHost.child.signalCode !== null),
        originalProfiledHost?.testCpuProfileIntervalUs);
      if (cleanup)
        try {
          await rm(root, { recursive: true, force: true });
        } catch (error) {
          cleanup = false;
          cleanupErrors.push(error);
        }
      try {
        await writeFile(
          receiptPath,
          JSON.stringify(
            {
              kind: 'TEST_NATIVE_V2_MODEL_PROBE',
              sourceHead,
              status: passed && cleanup && !originalFailure ? 'PASS' : 'INCOMPLETE',
              cleanup,
              version: '2.1.4',
              configurationSource: 'global-symlink-project-regular',
              digests,
              steps,
              requests,
              configurationPhases,
              nativeProcessCount: nativePids.length,
              hosts: hosts.map(({ exitCode, signalCode, stdoutValid, diagnosticBytes }) => ({
                exitCode,
                signalCode,
                stdoutValid,
                diagnosticBytes,
              })),
              configurationCapture,
              originalHostCpu,
              passiveNativeDiagnostics: passive.entries,
              lastObservedOriginalProbe: passive.lastObservedOriginalProbe,
              vendorAuthQualified: false,
              desktopQualified: false,
              releaseQualified: false,
            },
            null,
            2
          ) + '\n',
          { mode: 0o600 }
        );
      } catch (error) {
        cleanupErrors.push(error);
      }
      if (originalFailure || cleanupErrors.length) {
        try {
          const failure = passive.entries.find(row => row.event === 'metadata-read-failed');
          // Already twice-projected fixed fields only; never print the original error/receipt/entry.
          const line = JSON.stringify({ kind: 'TEST_NATIVE_V2_CATALOG_FAILURE', diagnosticOnly: true, sourceHead,
            configurationCapture, cpuStatus: originalHostCpu.status, cpu: projectOriginalHostCpuFailure(originalHostCpu),
            unknownProbeCancelled, catalogAttempted, catalogCompleted, catalogPhase, catalogReply,
            modelRequests: requests.length, cleanup, traceLimited: passive.limited,
            lastObservedOriginalProbe: passive.lastObservedOriginalProbe,
            configurationPhase: configurationPhases.at(-1) ?? null,
            configurationCompleted: configurationPhases.filter(row => row.outcome === 'fulfilled').length,
            metadataFailure: failure ? { epoch: failure.epoch, stage: failure.stage, code: failure.code,
              elapsedMs: failure.durationMs, deadlineExpired: failure.deadlineExpired, aborted: failure.aborted } : null });
          if (Buffer.byteLength(line) <= 2048) console.log(line);
        } catch { /* Best-effort evidence never replaces the original failure or cleanup outcome. */ }
      }
    }
    if (originalFailure && cleanupErrors.length)
      throw new AggregateError(
        [originalFailure, ...cleanupErrors],
        'TEST probe and cleanup failed'
      );
    if (originalFailure) throw originalFailure;
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'TEST probe cleanup failed');
  }
);
