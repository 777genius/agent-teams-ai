// @vitest-environment node
import { expect, it } from 'vitest';

import {
  connection,
  type CatalogProvider,
} from '../../../src/features/runtime-provider-management/main/adapters/output/capturedManagementCatalog';

const provider = (overrides: Partial<CatalogProvider>): CatalogProvider => ({
  providerId: 'TEST-provider',
  displayName: 'TEST provider',
  source: null,
  connected: false,
  configured: false,
  defaultModelId: null,
  modelCount: 0,
  models: [],
  authMethods: ['api'],
  ...overrides,
});

it('offers an explicit forget for a V2 key that the Host still manages without a verified connection', () => {
  const view = connection(
    provider({ runtimeGeneration: 'v2', source: 'api', connected: false, configured: true })
  );
  const forget = view.actions.find((action) => action.id === 'forget');
  expect(forget).toMatchObject({ enabled: true, ownershipScope: 'local', requiresSecret: false });
});

it('keeps V2 providers without a managed key free of a forget action', () => {
  const view = connection(provider({ runtimeGeneration: 'v2', source: 'env', connected: false }));
  expect(view.actions.map((action) => action.id)).not.toContain('forget');
});
