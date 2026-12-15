/** Real server routing must carry bounded original Host run selections without truncation. */
import {
  HOST_TEAM_RUN_ID_MAX_LENGTH,
  hostTeamRunId,
  parseHostTeamRunId,
} from '@features/agent-backend/contracts';
import { HttpServer } from '@main/services/infrastructure/HttpServer';
import { afterEach, expect, it, vi } from 'vitest';

import type { HttpServices } from '@main/http';
import type { FastifyInstance } from 'fastify';

let server: HttpServer | undefined;

afterEach(async () => {
  await server?.stop();
  server = undefined;
});

/** Use the production server and router; only the terminal status reader is an owned fixture. */
async function startServer() {
  const getProvisioningStatus = vi.fn(async (runId: string) => {
    parseHostTeamRunId(runId);
    return { runId, teamName: 'TEST-host-run', status: 'completed' };
  });
  server = new HttpServer();
  await server.start(
    {
      teamApis: { provisioningStatus: { getProvisioningStatus } },
    } as unknown as HttpServices,
    async () => {},
    0
  );
  // Injection uses the already-started production router without guessing its ephemeral port.
  const app = (server as unknown as { app: FastifyInstance }).app;
  return { app, getProvisioningStatus };
}

it.each([
  ['ordinary original identity', '20235fe6-a4c7-568e-b796-6de51278138f'],
  ['maximum encoded identity components', '\uFFFF'.repeat(256)],
])('routes %s through the original provisioning status endpoint', async (_label, component) => {
  const runId = hostTeamRunId(component, component, component);
  const { app, getProvisioningStatus } = await startServer();
  const response = await app.inject({
    method: 'GET',
    url: '/api/teams/provisioning/' + encodeURIComponent(runId),
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().runId).toBe(runId);
  expect(getProvisioningStatus).toHaveBeenCalledExactlyOnceWith(runId);
});

it('keeps an explicit finite routing limit before any status reader runs', async () => {
  const { app, getProvisioningStatus } = await startServer();
  const response = await app.inject({
    method: 'GET',
    url: '/api/teams/provisioning/' + 'x'.repeat(HOST_TEAM_RUN_ID_MAX_LENGTH + 1),
  });
  expect(response.statusCode).toBe(414);
  expect(getProvisioningStatus).not.toHaveBeenCalled();
});
