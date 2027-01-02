import { describe, expect, it } from 'vitest';

import { legacyOpenCodeRuntimeBinarySizeError } from './openCodeLegacyRuntimeCompatibility';

describe('legacy OpenCode runtime binary size', () => {
  it('accepts the new runtime limit and rejects larger binaries', () => {
    const limit = 350 * 1024 * 1024;
    expect(legacyOpenCodeRuntimeBinarySizeError(256 * 1024 * 1024 + 1)).toBeNull();
    expect(legacyOpenCodeRuntimeBinarySizeError(limit)).toBeNull();
    expect(legacyOpenCodeRuntimeBinarySizeError(limit + 1)).not.toBeNull();
  });
});
