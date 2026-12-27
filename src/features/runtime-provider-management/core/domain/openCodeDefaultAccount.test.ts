import { expect, it } from 'vitest';

import { selectDefaultOpenCodeAccount } from './openCodeDefaultAccount';

const pick = (rows: { id: string; connected: boolean; savedInAgentTeams: boolean }[]) =>
  selectDefaultOpenCodeAccount(rows, (row) => row)?.id;

it('prefers the Agent Teams account with providers, else the only usable account', () => {
  const native = { id: 'native', connected: true, savedInAgentTeams: false };
  const saved = { id: 'saved', connected: true, savedInAgentTeams: true };
  expect(pick([native, saved])).toBe('saved');
  expect(pick([native, { ...saved, connected: false }])).toBe('native');
  expect(pick([{ ...native, connected: false }])).toBe('native');
  expect(pick([native, { ...native, id: 'other' }])).toBeUndefined();
  expect(pick([saved, { ...saved, id: 'saved-2' }])).toBeUndefined();
});
