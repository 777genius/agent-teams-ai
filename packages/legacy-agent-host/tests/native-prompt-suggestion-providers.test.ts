import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';

import {
  parsePromptSuggestionProviders,
  captureTeamHostStartupOptions,
} from '../dist/composition/createCapturedPromptSuggestionBinding.js';

test('the Main startup preference is a strict subset of the known providers', () => {
  assert.deepEqual(parsePromptSuggestionProviders(''), []);
  assert.deepEqual(parsePromptSuggestionProviders('claude'), ['claude']);
  assert.deepEqual(parsePromptSuggestionProviders('claude,codex'), ['claude', 'codex']);
  // A typo, a duplicate or an unknown provider must fail closed instead of silently enabling extra inference.
  for (const invalid of [
    'Claude',
    'claude,',
    ',claude',
    'claude,claude',
    'opencode',
    'claude, codex',
    '1',
    'all',
  ])
    assert.throws(
      () => parsePromptSuggestionProviders(invalid),
      /Invalid native suggestion providers/u,
      invalid
    );
});

test('stable Host entry captures both Main preferences only on the process transport', () => {
  const processStreams = { input: process.stdin, output: process.stdout };
  const env = {
    AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS: 'claude,codex',
    AGENT_TEAMS_REVIEW_FLOW_DEFAULTS_DIRECTORY: '/TEST/review-defaults',
  };
  const original = captureTeamHostStartupOptions(processStreams, env);
  assert.deepEqual(original, {
    promptSuggestionProviders: ['claude', 'codex'],
    reviewFlowDefaultsDirectory: '/TEST/review-defaults',
  });
  env.AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS = '';
  env.AGENT_TEAMS_REVIEW_FLOW_DEFAULTS_DIRECTORY = '';
  assert.deepEqual(
    original,
    {
      promptSuggestionProviders: ['claude', 'codex'],
      reviewFlowDefaultsDirectory: '/TEST/review-defaults',
    },
    'already captured preferences never change'
  );
  assert.deepEqual(captureTeamHostStartupOptions(processStreams, env), {
    promptSuggestionProviders: [],
  });
  assert.deepEqual(captureTeamHostStartupOptions(processStreams, {}), {});
  assert.throws(
    () =>
      captureTeamHostStartupOptions(processStreams, {
        AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS: 'opencode',
      }),
    /Invalid native suggestion providers/u
  );
  const pipe = new PassThrough();
  try {
    for (const streams of [
      { input: pipe, output: pipe },
      { input: process.stdin, output: pipe },
      { input: pipe, output: process.stdout },
    ])
      assert.equal(
        captureTeamHostStartupOptions(streams, {
          AGENT_TEAMS_NATIVE_NEXT_PROMPT_PROVIDERS: 'invalid',
          AGENT_TEAMS_REVIEW_FLOW_DEFAULTS_DIRECTORY: '/TEST/foreign',
        }),
        undefined,
        'in-process composition must not consume the process startup preferences'
      );
  } finally {
    pipe.destroy();
  }
});
