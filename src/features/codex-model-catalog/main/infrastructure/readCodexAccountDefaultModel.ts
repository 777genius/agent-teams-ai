import { normalizeCodexAppServerModels } from '@features/codex-model-catalog/core/domain/normalizeCodexAppServerModel';
import {
  CodexAppServerSessionFactory,
  JsonRpcStdioClient,
} from '@main/services/infrastructure/codexAppServer';

import { CodexModelCatalogAppServerClient } from './CodexModelCatalogAppServerClient';

import type { Logger } from '@shared/utils/logger';

/**
 * The launch model the Codex account's own catalog (`model/list`) marks as default, or its first
 * visible model when none is marked. `null` when the catalog lists no usable model.
 */
export async function readCodexAccountDefaultModel(input: {
  binaryPath: string;
  env: NodeJS.ProcessEnv;
  logger: Pick<Logger, 'warn'>;
}): Promise<string | null> {
  const client = new CodexModelCatalogAppServerClient(
    new CodexAppServerSessionFactory(new JsonRpcStdioClient(input.logger))
  );
  const response = await client.readModelCatalog({ binaryPath: input.binaryPath, env: input.env });
  const catalog = normalizeCodexAppServerModels(response.data ?? []);
  return catalog.models.find((model) => model.id === catalog.defaultModelId)?.launchModel ?? null;
}
