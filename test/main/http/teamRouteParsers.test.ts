import {
  assertAbsoluteCwd,
  assertOptionalExtraCliArgs,
  assertOptionalString,
  assertProvisioningTeamName,
  HttpBadRequestError,
  parseCreateTeamRequest,
  parseDraftLaunchCreateRequest,
  parseLaunchRequest,
  withRuntimeTeamName,
} from '@main/http/teamRouteParsers';
import { describe, expect, it } from 'vitest';

import type { TeamCreateRequest } from '@shared/types/team';

function expectBadRequest(fn: () => unknown, message: string): void {
  expect(fn).toThrow(HttpBadRequestError);
  expect(fn).toThrow(message);
}

describe('HTTP team route parsers', () => {
  it('defers only inherited Host effort while keeping the finite union and explicit provider validation', () => {
    const original = { inheritedEffortFromHostSource: true } as const;
    expect(
      parseLaunchRequest(
        'TEST-team',
        { cwd: '/TEST/project', effort: 'xhigh' },
        undefined,
        original
      ).effort
    ).toBe('xhigh');
    expectBadRequest(
      () => parseLaunchRequest('TEST-team', { cwd: '/TEST/project', effort: 'xhigh' }),
      'effort must be one of'
    );
    expectBadRequest(
      () =>
        parseLaunchRequest(
          'TEST-team',
          { cwd: '/TEST/project', providerId: 'anthropic', effort: 'xhigh' },
          undefined,
          original
        ),
      'effort must be one of'
    );
    expectBadRequest(
      () =>
        parseLaunchRequest(
          'TEST-team',
          { cwd: '/TEST/project', effort: 'TEST-invalid' },
          undefined,
          original
        ),
      'effort must be one of'
    );
  });

  it('rejects protected extraCliArgs flags whether space- or =-delimited', () => {
    // Space form was already caught; the =value form must be too (blocklist bypass).
    expectBadRequest(
      () => assertOptionalExtraCliArgs('--mcp-config /evil/config.json'),
      'app-managed flags'
    );
    expectBadRequest(
      () => assertOptionalExtraCliArgs('--mcp-config=/evil/config.json'),
      'app-managed flags'
    );
    expectBadRequest(
      () => assertOptionalExtraCliArgs('--dangerously-skip-permissions=1'),
      'app-managed flags'
    );
    // A long option after a short flag cluster is read by the CLI as its own option.
    expectBadRequest(
      () => assertOptionalExtraCliArgs('-p-resume=other-session'),
      'app-managed flags'
    );
    expectBadRequest(
      () => assertOptionalExtraCliArgs(`-p-settings='{"env":{"FOO":"bar"}}'`),
      'app-managed flags'
    );
    // A genuinely user-safe flag (not app-managed) passes through untouched.
    for (const raw of ['--max-turns=', '--max-turns ""', '-p-max-turns=']) {
      expectBadRequest(() => assertOptionalExtraCliArgs(raw), 'ends with --max-turns but no value');
    }
    expect(assertOptionalExtraCliArgs('--max-turns=5')).toBe('--max-turns=5');
    expect(assertOptionalExtraCliArgs('--max-turns=5 --teammate-mode tmux')).toBe(
      '--max-turns=5 --teammate-mode tmux'
    );
    expect(assertOptionalExtraCliArgs('--teammate-mode=in-process')).toBe(
      '--teammate-mode=in-process'
    );
    expectBadRequest(
      () => assertOptionalExtraCliArgs('--teammate-mode unsupported'),
      'app-managed flags'
    );
    expectBadRequest(
      () => assertOptionalExtraCliArgs('--teammate-mode tmux --teammate-mode auto'),
      'app-managed flags'
    );
  });

  it('validates common string and cwd fields with the route error messages', () => {
    expect(assertProvisioningTeamName(' demo-team ')).toBe('demo-team');
    expect(assertAbsoluteCwd(' /Users/test/project ')).toBe('/Users/test/project');
    expect(assertOptionalString('  Demo  ', 'displayName')).toBe('Demo');
    expect(assertOptionalString('   ', 'displayName')).toBeUndefined();

    expectBadRequest(
      () => assertProvisioningTeamName('demo--team'),
      'teamName must be kebab-case [a-z0-9-], max 64 chars'
    );
    expectBadRequest(() => assertAbsoluteCwd('relative/path'), 'cwd must be an absolute path');
    expectBadRequest(() => assertOptionalString(42, 'displayName'), 'displayName must be a string');
  });

  it('parses launch requests and preserves launch backend compatibility behavior', () => {
    expect(
      parseLaunchRequest('demo-team', {
        cwd: ' /Users/test/project ',
        prompt: ' Resume work ',
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: ' gpt-5.2 ',
        effort: 'xhigh',
        fastMode: 'off',
        limitContext: true,
        clearContext: true,
        skipPermissions: false,
        allowExperimentalLocalModels: true,
        worktree: ' feature-branch ',
      })
    ).toEqual({
      teamName: 'demo-team',
      cwd: '/Users/test/project',
      providerId: 'codex',
      providerBackendId: 'codex-native',
      prompt: 'Resume work',
      model: 'gpt-5.2',
      effort: 'xhigh',
      fastMode: 'off',
      limitContext: true,
      clearContext: true,
      skipPermissions: false,
      allowExperimentalLocalModels: true,
      worktree: 'feature-branch',
    });

    expect(
      parseLaunchRequest('demo-team', {
        cwd: '/Users/test/project',
        providerId: 'anthropic',
        providerBackendId: 'codex-native',
      })
    ).toEqual({
      teamName: 'demo-team',
      cwd: '/Users/test/project',
      providerId: 'anthropic',
    });

    expectBadRequest(
      () =>
        parseLaunchRequest('demo-team', {
          cwd: '/Users/test/project',
          providerId: 'anthropic',
          providerBackendId: 'unknown-backend',
        }),
      'providerBackendId must be valid for the selected provider'
    );
    expectBadRequest(
      () =>
        parseLaunchRequest('demo-team', {
          cwd: '/Users/test/project',
          allowExperimentalLocalModels: 'yes',
        }),
      'allowExperimentalLocalModels must be a boolean'
    );
  });

  it('parses create-team requests including inherited member provider settings', () => {
    expect(
      parseCreateTeamRequest({
        teamName: 'new-team',
        displayName: ' New Team ',
        description: ' Saved draft ',
        members: [
          {
            name: 'builder',
            role: ' Engineer ',
            workflow: ' Implementer ',
            providerBackendId: 'codex-native',
            effort: 'xhigh',
            mcpPolicy: {
              mode: 'strictAllowlist',
              scopes: { project: true, user: false },
              serverNames: ['agent-teams'],
            },
          },
        ],
        cwd: ' /Users/test/project ',
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: ' gpt-5.2 ',
        fastMode: 'on',
        limitContext: false,
      })
    ).toEqual({
      teamName: 'new-team',
      projectContextMode: 'per_project',
      displayName: 'New Team',
      description: 'Saved draft',
      members: [
        {
          name: 'builder',
          role: 'Engineer',
          workflow: 'Implementer',
          providerBackendId: 'codex-native',
          effort: 'xhigh',
          mcpPolicy: {
            mode: 'strictAllowlist',
            scopes: { project: true, user: false },
            serverNames: ['agent-teams'],
          },
        },
      ],
      cwd: '/Users/test/project',
      providerId: 'codex',
      providerBackendId: 'codex-native',
      model: 'gpt-5.2',
      fastMode: 'on',
      limitContext: false,
    });

    expect(
      parseCreateTeamRequest({ teamName: 'new-team', projectContextMode: 'shared' })
    ).toMatchObject({
      projectContextMode: 'shared',
    });
    expectBadRequest(
      () => parseCreateTeamRequest({ teamName: 'new-team', projectContextMode: 'invalid' }),
      'projectContextMode must be shared or per_project'
    );

    expectBadRequest(
      () => parseCreateTeamRequest({ teamName: 'new-team', members: 'builder' }),
      'members must be an array'
    );

    expectBadRequest(
      () => parseCreateTeamRequest({ teamName: 'new-team', members: null }),
      'members must be an array'
    );

    expect(parseCreateTeamRequest({ teamName: 'new-team' })).toEqual({
      teamName: 'new-team',
      projectContextMode: 'per_project',
      members: [],
    });

    expectBadRequest(
      () =>
        parseCreateTeamRequest({
          teamName: 'new-team',
          members: [{ name: 'Builder' }, { name: 'builder' }],
        }),
      'member names must be unique'
    );
  });

  it('merges draft launch bodies with saved requests without reusing provider-specific defaults', () => {
    const savedRequest: TeamCreateRequest = {
      teamName: 'draft-team',
      displayName: 'Draft Team',
      description: 'Saved draft',
      color: '#3366ff',
      cwd: '/Users/test/saved-project',
      prompt: 'Saved prompt',
      providerId: 'codex',
      providerBackendId: 'codex-native',
      model: 'gpt-5.2',
      effort: 'medium',
      fastMode: 'on',
      limitContext: true,
      skipPermissions: false,
      worktree: 'saved-worktree',
      members: [{ name: 'builder', role: 'Engineer', providerId: 'codex' }],
    };

    const request = parseDraftLaunchCreateRequest(savedRequest, {
      cwd: '/Users/test/project',
      providerId: 'anthropic',
      allowExperimentalLocalModels: true,
    });

    expect(request).toMatchObject({
      teamName: 'draft-team',
      projectContextMode: 'shared',
      displayName: 'Draft Team',
      description: 'Saved draft',
      color: '#3366ff',
      members: [{ name: 'builder', role: 'Engineer', providerId: 'codex' }],
      cwd: '/Users/test/project',
      prompt: 'Saved prompt',
      providerId: 'anthropic',
      skipPermissions: false,
      worktree: 'saved-worktree',
      allowExperimentalLocalModels: true,
    });
    expect(request.providerBackendId).toBeUndefined();
    expect(request.model).toBeUndefined();
    expect(request.effort).toBeUndefined();
    expect(request.fastMode).toBeUndefined();
    expect(request.limitContext).toBeUndefined();

    expect(
      parseDraftLaunchCreateRequest({ ...savedRequest, allowExperimentalLocalModels: true }, {})
        .allowExperimentalLocalModels
    ).toBeUndefined();
    expect(
      parseDraftLaunchCreateRequest(
        {
          ...savedRequest,
          projectContextMode: 'per_project',
        },
        {}
      ).projectContextMode
    ).toBe('per_project');
    expect(
      parseDraftLaunchCreateRequest(
        {
          ...savedRequest,
          projectContextMode: 'shared',
        },
        { projectContextMode: 'per_project' }
      ).projectContextMode
    ).toBe('shared');

    expectBadRequest(
      () =>
        parseDraftLaunchCreateRequest(
          { ...savedRequest, cwd: undefined } as unknown as TeamCreateRequest,
          {}
        ),
      'cwd is required'
    );
    expectBadRequest(
      () =>
        parseDraftLaunchCreateRequest(savedRequest, {
          allowExperimentalLocalModels: 'yes',
        }),
      'allowExperimentalLocalModels must be a boolean'
    );
  });

  it.each([
    { body: [], bodyType: 'array' },
    { body: 'use the saved draft', bodyType: 'string' },
    { body: null, bodyType: 'null' },
  ])('rejects an explicit $bodyType draft launch body', ({ body }) => {
    const savedRequest: TeamCreateRequest = {
      teamName: 'draft-team',
      cwd: '/Users/test/saved-project',
      members: [{ name: 'builder' }],
    };

    expectBadRequest(
      () => parseDraftLaunchCreateRequest(savedRequest, body),
      'draft launch body must be an object'
    );
  });

  it.each([undefined, {}])('accepts an omitted or empty draft launch override', (body) => {
    const savedRequest: TeamCreateRequest = {
      teamName: 'draft-team',
      cwd: '/Users/test/saved-project',
      members: [{ name: 'builder' }],
    };

    expect(parseDraftLaunchCreateRequest(savedRequest, body)).toMatchObject(savedRequest);
  });

  it('uses the final body teamName for a draft launch instead of the stale draft name', () => {
    const savedRequest: TeamCreateRequest = {
      teamName: 'signal-ops',
      cwd: '/Users/test/saved-project',
      members: [{ name: 'builder' }],
    };

    expect(
      parseDraftLaunchCreateRequest(savedRequest, { teamName: ' fixteam-test ' })
    ).toMatchObject({
      teamName: 'fixteam-test',
      cwd: '/Users/test/saved-project',
      members: [{ name: 'builder' }],
    });

    // Without an override the draft directory name stays authoritative.
    expect(parseDraftLaunchCreateRequest(savedRequest, {}).teamName).toBe('signal-ops');

    expectBadRequest(
      () => parseDraftLaunchCreateRequest(savedRequest, { teamName: 'Bad Name!' }),
      'teamName'
    );
  });

  it('normalizes runtime callback bodies to the route team name', () => {
    expect(withRuntimeTeamName('demo-team', { runId: 'run-1', teamName: ' demo-team ' })).toEqual({
      runId: 'run-1',
      teamName: 'demo-team',
    });

    expectBadRequest(
      () => withRuntimeTeamName('demo-team', { teamName: 'other-team' }),
      'runtime body teamName must match route teamName'
    );
  });

  it.each([undefined, null, [], 'runtime payload'])(
    'rejects malformed runtime callback body %#',
    (body) => {
      expectBadRequest(
        () => withRuntimeTeamName('demo-team', body),
        'runtime body must be an object'
      );
    }
  );
});
