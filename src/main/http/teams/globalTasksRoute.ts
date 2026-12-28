import { parseGlobalTaskQuery } from '@shared/utils/globalTaskQuery';

import type { HttpServices } from '../index';
import type { FastifyInstance } from 'fastify';

export function registerGlobalTasksRoute(
  app: FastifyInstance,
  services: Pick<HttpServices, 'teamDataApi'>
): void {
  app.get<{ Querystring: Record<string, unknown> }>('/api/tasks/global', async (request, reply) => {
    const { includeHistory, ...rest } = request.query;
    const query = parseGlobalTaskQuery({
      ...rest,
      ...(includeHistory === undefined
        ? {}
        : {
            includeHistory:
              includeHistory === 'true'
                ? true
                : includeHistory === 'false'
                  ? false
                  : includeHistory,
          }),
    });
    if (!query) return reply.code(400).send({ error: 'Invalid global task query' });
    if (!services.teamDataApi?.getAllTasks) {
      return reply.code(501).send({ error: 'Team task history is unavailable in this mode' });
    }
    try {
      return reply.send(await services.teamDataApi.getAllTasks(query));
    } catch {
      return reply.code(500).send({ error: 'Unable to load team tasks' });
    }
  });
}
