import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tools/owned-process-broker/protocol.test.ts',
      'tools/owned-process-broker/nativeGateEvents.test.ts',
      'tools/owned-process-broker/nativeGateContext.test.ts',
      'tools/owned-process-broker/nativeSourceSelfDigest.test.ts',
      'tools/owned-process-broker/nativeSourcePublicationDiagnostic.test.ts',
    ],
    testTimeout: 5000,
  },
});
