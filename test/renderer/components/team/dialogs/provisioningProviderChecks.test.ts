import { describe, expect, it } from 'vitest';

import {
  retainEqualProvisioningChecks,
  retainEqualProvisioningWarnings,
  type ProvisioningProviderCheck,
} from '@renderer/components/team/dialogs/provisioningProviderChecks';

describe('preflight state identity', () => {
  const initial: ProvisioningProviderCheck[] = [
    { providerId: 'anthropic', status: 'checking', backendSummary: null, details: ['Loading'] },
  ];

  it('retains state when repeated checks and warnings have the same contents', () => {
    const repeated = [{ ...initial[0], details: ['Loading'] }];
    expect(retainEqualProvisioningChecks(initial, repeated)).toBe(initial);
    const warnings = ['Warning'];
    expect(retainEqualProvisioningWarnings(warnings, ['Warning'])).toBe(warnings);
    const empty: string[] = [];
    expect(retainEqualProvisioningWarnings(empty, [])).toBe(empty);
  });

  it('publishes changes to status, details, order, overrides, and warnings', () => {
    for (const patch of [
      { status: 'ready' as const },
      { details: ['New detail'] },
      { backendSummary: 'New backend' },
      { experimentalOverrideAvailable: true },
    ]) {
      const next = [{ ...initial[0], ...patch }];
      expect(retainEqualProvisioningChecks(initial, next)).toBe(next);
    }
    const added: ProvisioningProviderCheck[] = [
      ...initial,
      { providerId: 'codex', status: 'pending', details: [] },
    ];
    expect(retainEqualProvisioningChecks(initial, added)).toBe(added);
    const reversed = [...added].reverse();
    expect(retainEqualProvisioningChecks(added, reversed)).toBe(reversed);
    const warnings = ['New warning'];
    expect(retainEqualProvisioningWarnings(['Old warning'], warnings)).toBe(warnings);
  });
});
