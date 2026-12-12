import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readPackagedHostValue } from './product-team-packaged.ts';
import { verifiedCompatibleProviderSummary } from './provider-ui-diagnostics.mjs';

const team = Object.freeze({ name: 'TEST-packaged', key: 'host-team:TEST-original',
  handle: Object.freeze({ handleId: 'TEST-original' }) });
function fixture(options: { replaceAfterRead?: boolean; refusal?: boolean } = {}) {
  let invoked = false;
  const calls: { operation: string; handle: { handleId: string }; commandId: string }[] = [];
  const value = { revision: 'TEST-revision', members: [] };
  const context = { window: { electronAPI: {
    get teams(): never { throw new Error('Legacy Team port must not be read'); },
    agentBackend: {
      getConnections: async () => ({ state: 'ready', bindings: [{
        handle: { handleId: options.replaceAfterRead && invoked ? 'TEST-replacement' : team.handle.handleId },
        label: team.name, projectContextMode: 'shared', members: [],
      }] }),
      invoke: async (request: (typeof calls)[number]) => {
        calls.push(request); invoked = true;
        return options.refusal ? { ok: false, code: 'hold' } : { ok: true, value };
      },
    },
  } } };
  return { calls, value,
    cdp: { evaluate: async <T>(expression: string): Promise<T> => runInNewContext(expression, context) },
  };
}

test('packaged Team observation uses the original public Host read without a DEV or legacy bridge', async () => {
  const f = fixture();
  assert.equal(await readPackagedHostValue(f.cdp, team, 'team.roster.read'), f.value);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.operation, 'team.roster.read');
  assert.equal(f.calls[0]!.handle.handleId, team.handle.handleId);
  assert.match(f.calls[0]!.commandId, /^[0-9a-f-]{36}$/);
});
test('an original handle changed during the read cannot publish its stale reply', async () => {
  const f = fixture({ replaceAfterRead: true });
  await assert.rejects(readPackagedHostValue(f.cdp, team, 'team.snapshot'), /original captured Host handle/);
  assert.equal(f.calls.length, 1);
});
test('a refused public Host read remains a failed observation', async () => {
  const f = fixture({ refusal: true });
  await assert.rejects(readPackagedHostValue(f.cdp, team, 'team.snapshot'), /Original Host read refused/);
});
test('the packaged observation helper cannot dispatch a lifecycle mutation', async () => {
  const f = fixture();
  await assert.rejects(Reflect.apply(readPackagedHostValue, undefined, [f.cdp, team, 'runtime.stop', {}]));
  assert.equal(f.calls.length, 0);
});

test('compatible Settings readiness joins the authenticated label, exact backend and selected card', () => {
  const observe = (options: { label?: string; color?: string; backend?: string;
    checked?: string[]; duplicateLabel?: boolean; duplicateSummary?: boolean } = {}) => {
    const status = { textContent: options.label ?? 'Using API key',
      color: options.color ?? 'rgb(74, 222, 128)' };
    const labels = [status, { textContent: options.backend ?? 'Runtime: Anthropic-compatible',
      color: 'rgb(148, 163, 184)' }, ...(options.duplicateLabel ? [status] : [])];
    const summary = { querySelectorAll: (selector: string) => {
      assert.equal(selector, 'span'); return labels;
    } };
    const checked = options.checked ?? ['connection-method-compatible'];
    const cards = ['auto', 'oauth', 'api_key', 'compatible'].map(method => ({
      getAttribute: (name: string) => name === 'data-testid' ? 'connection-method-' + method
        : checked.includes('connection-method-' + method) ? 'true' : 'false',
    }));
    const dialog = { querySelectorAll: (selector: string) => {
      if (selector === '[data-testid=provider-runtime-summary]')
        return options.duplicateSummary ? [summary, summary] : [summary];
      assert.equal(selector, '[data-testid^="connection-method-"]'); return cards;
    } };
    return runInNewContext(verifiedCompatibleProviderSummary, {
      document: { querySelectorAll: (selector: string) => {
        assert.equal(selector, '[role=dialog]'); return [dialog];
      } },
      getComputedStyle: (element: { color: string }) => ({ color: element.color }),
    });
  };
  assert.equal(observe(), 'Using API key');
  assert.equal(observe({ label: 'Using compatible endpoint' }), 'Using compatible endpoint');
  for (const changed of [
    { label: 'Compatible endpoint catalog verified' },
    { label: 'Checking...' },
    { color: 'rgb(148, 163, 184)' },
    { backend: 'Runtime: Anthropic API' },
    { backend: 'Runtime: unknown' },
    { checked: ['connection-method-api_key'] },
    { checked: ['connection-method-compatible', 'connection-method-api_key'] },
    { duplicateLabel: true },
    { duplicateSummary: true },
  ]) assert.equal(observe(changed), null);
});
