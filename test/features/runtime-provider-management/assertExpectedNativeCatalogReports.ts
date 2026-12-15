import { expect, vi } from 'vitest';

import type { RuntimeProviderManagementErrorDto } from '../../../src/features/runtime-provider-management/contracts';

/** Consume only warnings already proven to equal the actual returned Main reports. */
export function assertExpectedNativeCatalogReports(
  expected: readonly {
    operation: 'provider_directory' | 'provider_models';
    sourceProviderId: string | null;
    error: RuntimeProviderManagementErrorDto | null | undefined;
  }[]
): void {
  const calls = expected.map(({ operation, sourceProviderId, error }) => {
    expect(error?.diagnostics?.reportId).toMatch(/^oc-[a-f0-9]{32}$/);
    expect(error?.diagnostics).toMatchObject({
      stage: 'unknown',
      operation: 'management.catalog',
      binaryRole: 'opencode',
    });
    const diagnostics = error!.diagnostics!;
    return [
      '[OpenCodeCatalog]',
      `OpenCode catalog ${operation} failed, report ${diagnostics.reportId}`,
      { sourceProviderId, message: error!.message, diagnostics },
    ];
  });
  expect(new Set(expected.map((value) => value.error!.diagnostics!.reportId)).size).toBe(
    expected.length
  );
  expect(vi.isMockFunction(console.warn)).toBe(true);
  const warning = vi.mocked(console.warn);
  expect(warning.mock.calls).toHaveLength(calls.length);
  expect(warning.mock.calls).toEqual(expect.arrayContaining(calls));
  // Every warning has been checked, including namespace, source, message and full returned DTO.
  // Any extra/mismatching warning throws above and remains visible to the original global guard.
  warning.mockClear();
}
