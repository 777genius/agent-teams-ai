import { describe, expect, it } from 'vitest';

import { buildMembersFromDrafts, createMemberDraftsFromInputs } from './membersEditorUtils';

describe('buildMembersFromDrafts GetTok route qualification', () => {
  it('replaces a bare native model ID with only its exact participant managed route', () => {
    const route = 'gateway-team-lead-0123456789ab/fixture-model';
    const members = buildMembersFromDrafts(
      [
        {
          id: 'alice',
          name: 'alice',
          roleSelection: '',
          customRole: '',
          providerId: 'opencode',
          model: 'fixture-model',
        } as never,
      ],
      {
        gatewayBindings: {
          teamName: 'alpha',
          pending: false,
          error: null,
          bindings: [
            {
              teamName: 'alpha',
              memberName: 'alice',
              profileId: 'profile',
              profileDisplayName: 'GetTok',
              gatewayUsageRef: 'usage-alice',
              boundAt: '2026-12-08T00:00:00Z',
              credentialStatus: 'ready',
              managedModelRoute: route,
              managed: {
                kind: 'gettok',
                accountId: '1',
                grantId: 'grant-1',
                bindingId: 'binding-alice',
                keyId: '1',
                revision: 1,
                runtimeId: 'opencode',
                modelId: 'fixture-model',
              },
            },
          ],
        },
      }
    );
    expect(members[0]?.model).toBe(route);
  });
});

describe('createMemberDraftsFromInputs', () => {
  it('derives deterministic ids from member names so rebuilt drafts keep identity', () => {
    const inputs = [
      { name: 'Alice', role: 'reviewer' },
      { name: 'bob', role: '' },
    ];

    const first = createMemberDraftsFromInputs(inputs);
    const second = createMemberDraftsFromInputs(inputs);

    expect(first.map((draft) => draft.id)).toEqual(['alice', 'bob']);
    expect(second.map((draft) => draft.id)).toEqual(first.map((draft) => draft.id));
  });

  it('trims and lowercases names when deriving ids', () => {
    const [draft] = createMemberDraftsFromInputs([{ name: '  Code-Reviewer  ' }]);
    expect(draft.id).toBe('code-reviewer');
  });

  it('dedupes colliding ids with -2/-3 suffixes', () => {
    const drafts = createMemberDraftsFromInputs([
      { name: 'alice' },
      { name: 'Alice ' },
      { name: 'ALICE' },
    ]);

    expect(drafts.map((draft) => draft.id)).toEqual(['alice', 'alice-2', 'alice-3']);
  });

  it('keeps blank-name ids stable across rebuilds from the same inputs', () => {
    // The launch dialog applies the roster twice per open (sync pass, then the
    // saved-request pass), so an unnamed row must not get a fresh id each time.
    const inputs = [{ name: 'alice' }, { name: '' }, { name: '   ' }];

    const first = createMemberDraftsFromInputs(inputs);
    const second = createMemberDraftsFromInputs(inputs);

    expect(first.map((draft) => draft.id)).toEqual(second.map((draft) => draft.id));
    expect(new Set(first.map((draft) => draft.id)).size).toBe(3);
    expect(first.every((draft) => Boolean(draft.id))).toBe(true);
  });

  it('does not let a blank-name fallback id collide with a real member name', () => {
    const drafts = createMemberDraftsFromInputs([{ name: 'unnamed-1' }, { name: '' }]);

    expect(drafts[0].id).toBe('unnamed-1');
    expect(drafts[1].id).not.toBe(drafts[0].id);
  });

  it('does not let removed members consume dedupe suffixes', () => {
    const drafts = createMemberDraftsFromInputs([
      { name: 'alice', removedAt: Date.now() },
      { name: 'alice' },
    ]);

    expect(drafts).toHaveLength(1);
    expect(drafts[0].id).toBe('alice');
  });
});
