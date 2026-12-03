import { describe, expect, it } from 'vitest';

import {
  redactSessionPreview,
  safeBranch,
} from '../../../src/features/pr-monitor/main/adapters/output/sessionSourceShared';

describe('session preview privacy', () => {
  it.each([
    'ghp_' + 'a'.repeat(32),
    'github_pat_' + 'b'.repeat(32),
    'glpat-' + 'c'.repeat(32),
    'npm_' + 'd'.repeat(32),
    'dckr_pat_' + 'e'.repeat(32),
    'sk-' + 'f'.repeat(32),
    'sk-proj-' + 'g'.repeat(32),
    'sk-ant-' + 'h'.repeat(32),
    'xoxb-' + 'i'.repeat(32),
    'AKIA' + 'J'.repeat(16),
    'AIza' + 'k'.repeat(32),
    'sk_live_' + 'l'.repeat(32),
    'rk_test_' + 'm'.repeat(32),
    'eyJ' + 'n'.repeat(12) + '.' + 'o'.repeat(12) + '.' + 'p'.repeat(12),
  ])('redacts a synthetic provider credential without losing adjacent prose: %s', (secret) => {
    expect(redactSessionPreview('before ' + secret + ' after')).toBe('before [redacted] after');
  });

  it.each([
    [
      'Implement the board. GITHUB_TOKEN=ghp_' + 'a'.repeat(32),
      'Implement the board. GITHUB_TOKEN=[redacted]',
    ],
    ['GITHUB_TOKEN=[redacted]', 'GITHUB_TOKEN=[redacted]'],
    ['[GITHUB_TOKEN=ghp_' + 'a'.repeat(32) + ']', '[GITHUB_TOKEN=[redacted]]'],
    ['Authorization: Bearer fixture-authorization', 'Authorization: [redacted]'],
    [
      'PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----',
      'PRIVATE_KEY=[redacted]',
    ],
    ['API_KEY=[redacted]fixture-suffix after=visible', 'API_KEY=[redacted] after=visible'],
    [
      'API_KEY=fixture-prefix[redacted]fixture-suffix after=visible',
      'API_KEY=[redacted] after=visible',
    ],
  ])('redacts assignments and existing markers exactly once: %s', (input, expected) => {
    expect(redactSessionPreview(input)).toBe(expected);
    expect(redactSessionPreview(expected)).toBe(expected);
  });

  it('redacts multiple quoted assignments while preserving ordinary metadata', () => {
    expect(
      redactSessionPreview(
        'before=visible API_KEY="alpha beta", PASSWORD=\'two words\'; ' +
          'CLIENT-SECRET=third ACCESS_KEY: fourth after=visible'
      )
    ).toBe(
      'before=visible API_KEY=[redacted], PASSWORD=[redacted]; ' +
        'CLIENT-SECRET=[redacted] ACCESS_KEY: [redacted] after=visible'
    );
  });

  it.each([
    JSON.stringify({ password: 'fixture-only', status: 'ready' }),
    JSON.stringify({ API_KEY: 'fixture-only "quoted"', status: 'ready' }),
    "{'password':'fixture-only','status':'ready'}",
  ])('redacts quoted assignment keys and complete quoted values', (text) => {
    const preview = redactSessionPreview(text);
    expect(preview).toContain('[redacted]');
    expect(preview).toContain('ready');
    expect(preview).not.toContain('fixture-only');
    expect(preview).not.toContain('quoted');
  });

  it('redacts the remainder of an unterminated quoted sensitive value', () => {
    expect(redactSessionPreview('{"password":"fixture-only')).toBe('{"password":[redacted]');
  });

  it('finds a secret assignment inside an ordinary quoted message', () => {
    const preview = redactSessionPreview('message="API_KEY=inner-secret" status=done');
    expect(preview).not.toContain('inner-secret');
    expect(preview).toContain('API_KEY=[redacted]');
    expect(preview).toContain('status=done');
  });

  it('preserves nonsensitive assignment names and unassigned keys', () => {
    const text = 'model=example tokenCount=3 status="working now" API_KEY=';
    expect(redactSessionPreview(text)).toBe(text);
  });

  it.each(['Bearer MixedCase_123+=', 'bAsIc QWxwaGE6YmV0YQ=='])(
    'redacts authorization values case-insensitively: %s',
    (authorization) => {
      expect(redactSessionPreview(authorization)).toBe('[redacted authorization]');
    }
  );
});

describe('session branch identity', () => {
  it.each([
    'topic\tother',
    'topic other',
    'topic\u0000other',
    'topic\u007fother',
    'topic\u202eother',
  ])('rejects whitespace and control characters: %s', (branch) => {
    expect(safeBranch(branch)).toBeNull();
  });

  it('preserves a normal branch including letters, numbers and path segments', () => {
    expect(safeBranch('feature/future-FU123')).toBe('feature/future-FU123');
  });
});
