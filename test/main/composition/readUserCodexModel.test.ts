import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readUserCodexModel } from '@main/composition/prepareHostSelection';

const dirs: string[] = [];
const home = (toml?: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-home-'));
  dirs.push(dir);
  if (toml !== undefined) writeFileSync(join(dir, 'config.toml'), toml);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('readUserCodexModel', () => {
  it('reads the top-level model key', () => {
    expect(readUserCodexModel(home('model = "gpt-6.1-terra" # mine\nsandbox = "x"\n'))).toBe(
      'gpt-6.1-terra'
    );
  });

  it('ignores a model key that belongs to a table', () => {
    expect(readUserCodexModel(home('[profiles.fast]\nmodel = "other"\n'))).toBeNull();
  });

  it('returns null when the config is missing or names no model', () => {
    expect(readUserCodexModel(home())).toBeNull();
    expect(readUserCodexModel(home('approval_policy = "never"\n'))).toBeNull();
  });
});
