/**
 * gettok-native-client-go.mts qualifies the installed public native client against
 * GetTok's real HTTP handlers and PostgreSQL authority. The owning Go scenario
 * approves a synthetic attempt and passes its one-use code through a private
 * file. All exchanges, resource reads and refusals then cross the HTTP boundary.
 * A controlled transport loses one already committed refresh response, proving
 * that an uncertain mutation is reported without replay or fabricated success.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { createNativeClient, NativeClientError } from '@get-tok/native-client';

import type { NativeExchangeInput } from '@get-tok/native-client';

interface NativeGoFixture {
  origin: string;
  accountId: string;
  installationId: string;
  exchange: NativeExchangeInput;
}

let phase = 'fixture';

/** requireUnauthorized checks the real host's stable typed refusal without logging authority. */
function requireUnauthorized(error: unknown): boolean {
  assert.ok(error instanceof NativeClientError);
  assert.equal(error.status, 401);
  assert.equal(error.reason, 'NATIVE_AUTHORIZATION_REQUIRED');
  return true;
}

/** run keeps every synthetic credential private while checking observable wire semantics. */
async function run(): Promise<void> {
  const fixtureFile = process.env.GETTOK_NATIVE_CLIENT_GO_FIXTURE;
  assert.ok(fixtureFile);
  const fixture = JSON.parse(await readFile(fixtureFile, 'utf8')) as NativeGoFixture;
  assert.equal(fixture.accountId, '9007199254740993');
  const client = createNativeClient({ baseUrl: fixture.origin });

  phase = 'exchange';
  const tokens = await client.exchange(fixture.exchange);
  assert.equal(tokens.contractVersion, 1);
  assert.equal(tokens.connection.accountId, fixture.accountId);
  assert.equal(tokens.connection.installationId, fixture.installationId);
  assert.equal(tokens.connection.revision, 1);
  assert.deepEqual(tokens.connection.capabilities, [
    'subscription:read',
    'models:read',
    'usage:read',
    'recipients:manage',
  ]);

  phase = 'connection';
  assert.deepEqual(await client.connection(tokens.accessToken), tokens.connection);
  await assert.rejects(client.connection('synthetic-invalid-bearer-000001'), requireUnauthorized);

  phase = 'absent-subscription';
  const status = await client.status(tokens.accessToken);
  assert.equal(status.accountId, fixture.accountId);
  assert.equal(status.grantId, tokens.connection.grantId);
  assert.equal(status.fundingMode, 'subscription');
  assert.equal(status.freshness, 'current');
  assert.equal(status.available, false);
  assert.equal(status.reason, 'no_subscription');
  assert.equal(status.subscription, null);
  assert.deepEqual(status.windows, []);
  assert.ok(Number.isFinite(Date.parse(status.observedAt)));
  const catalog = await client.models(tokens.accessToken);
  assert.equal(catalog.contractVersion, 1);
  assert.deepEqual(catalog.models, []);
  await assert.rejects(
    client.usage(tokens.accessToken, 'synthetic-unowned-binding-000001', {
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    }),
    requireUnauthorized
  );

  phase = 'cancel-before-dispatch';
  const cancellation = new AbortController();
  cancellation.abort();
  await assert.rejects(
    client.refresh(tokens.refreshToken, cancellation.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError'
  );
  assert.deepEqual(await client.connection(tokens.accessToken), tokens.connection);

  phase = 'lost-committed-refresh';
  let refreshRequests = 0;
  const lostResponse = new TypeError('Synthetic committed refresh response unavailable');
  const uncertainClient = createNativeClient({
    baseUrl: fixture.origin,
    transport: async (input, init) => {
      refreshRequests += 1;
      const response = await fetch(input, init);
      assert.equal(response.status, 200);
      // The actual server has committed rotation before the response is lost.
      // Consume its body privately, then deny the caller a successful receipt.
      await response.arrayBuffer();
      throw lostResponse;
    },
  });
  await assert.rejects(
    uncertainClient.refresh(tokens.refreshToken),
    (error: unknown) => error === lostResponse
  );
  assert.equal(refreshRequests, 1);
  await assert.rejects(client.connection(tokens.accessToken), requireUnauthorized);
  await assert.rejects(client.refresh(tokens.refreshToken), requireUnauthorized);
  assert.equal(refreshRequests, 1);
  process.stdout.write('{"nativeClientGo":"passed","transport":"actual-http"}\n');
}

await run().catch(() => {
  // Failure evidence contains a fixed scenario phase, never host payloads,
  // authorization codes, bearer credentials or the private fixture contents.
  process.stderr.write(JSON.stringify({ nativeClientGo: 'failed', phase }) + '\n');
  process.exitCode = 1;
});
