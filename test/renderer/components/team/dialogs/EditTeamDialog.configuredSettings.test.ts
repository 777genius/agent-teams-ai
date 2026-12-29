import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { HostTeamOperationError } from '@features/agent-backend/renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/api', () => ({
  api: {
    gatewayProvider: {
      listGatewayBindings: vi.fn(async () => []),
      unbindGatewayMember: vi.fn(async () => {}),
      reconcileGatewayDraftBindings: vi.fn(async () => undefined),
    },
    teams: {
      getSavedRequest: vi.fn(),
      getMemberSettingsTarget: vi.fn(async () => ({
        name: 'other',
        configuredSettingsFingerprint: 'a'.repeat(64),
      })),
      updateConfig: vi.fn(() => Promise.resolve()),
      updateMemberSettings: vi.fn(),
      replaceMembers: vi.fn(() => Promise.resolve()),
      removeMember: vi.fn(() => Promise.resolve()),
      restartMember: vi.fn(() => Promise.resolve()),
    },
  },
}));

vi.mock('@renderer/components/team/members/MembersEditorSection', async () => ({
  MembersEditorSection: vi.fn(
    ({
      members,
      onChange,
    }: {
      members: import('@renderer/components/team/members/membersEditorTypes').MemberDraft[];
      onChange: (
        members: import('@renderer/components/team/members/membersEditorTypes').MemberDraft[]
      ) => void;
    }) =>
      React.createElement(
        'div',
        null,
        React.createElement('pre', { 'data-testid': 'drafts' }, JSON.stringify(members)),
        ...(['role', 'runtime'] as const).map((field) =>
          React.createElement(
            'button',
            {
              key: field,
              onClick: () =>
                onChange([
                  {
                    ...members[0],
                    ...(field === 'role'
                      ? { roleSelection: 'Developer' }
                      : { model: 'edited/model' }),
                  },
                  ...members.slice(1),
                ]),
            },
            `change-member-${field}`
          )
        )
      )
  ),
  ...(await vi.importActual<typeof import('@renderer/components/team/members/membersEditorUtils')>(
    '@renderer/components/team/members/membersEditorUtils'
  )),
}));

vi.mock('@renderer/components/team/members/MemberDraftRow', () => ({
  MemberDraftRow: ({
    member,
    lockedRoleLabel,
    lockedModelAction,
  }: {
    member: { name: string };
    lockedRoleLabel?: string;
    lockedModelAction?: {
      label: string;
      onClick: () => void;
    };
  }) =>
    React.createElement(
      'div',
      null,
      member.name,
      lockedRoleLabel ? ` ${lockedRoleLabel}` : '',
      lockedModelAction
        ? React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'lead-runtime-action',
              onClick: lockedModelAction.onClick,
            },
            lockedModelAction.label
          )
        : null
    ),
}));

vi.mock('@renderer/components/ui/button', () => ({
  Button: ({
    children,
    onClick,
    type,
    disabled,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
  }) => React.createElement('button', { type: type ?? 'button', onClick, disabled }, children),
}));

vi.mock('@renderer/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? React.createElement('div', null, children) : null,
  DialogContent: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogDescription: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogFooter: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogHeader: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogTitle: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

vi.mock('@renderer/hooks/useTheme', () => ({
  useTheme: () => ({ isLight: false }),
}));

vi.mock('@renderer/hooks/useFileListCacheWarmer', () => ({
  useFileListCacheWarmer: () => undefined,
}));

vi.mock('@renderer/constants/teamColors', () => ({
  getTeamColorSet: () => ({ border: '#22c55e' }),
  getThemedBadge: () => '#0f172a',
}));

import { api } from '@renderer/api';
import { EditTeamDialog } from '@renderer/components/team/dialogs/EditTeamDialog';
import { createEditTeamHostSubmission } from '@renderer/components/team/dialogs/editTeamHostSubmission';
import { MembersEditorSection } from '@renderer/components/team/members/MembersEditorSection';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';

import type { ResolvedTeamMember } from '@shared/types';

const sourceMembers = () =>
  [
    { name: 'other', role: 'Reviewer' },
    {
      name: 'zai-one',
      providerId: 'opencode',
      model: 'zai-coding-plan/glm-5.2',
      configuredRuntimeSettings: { providerId: 'opencode', model: 'zai-coding-plan/glm-5.3' },
    },
    {
      name: 'inherited',
      providerId: 'codex',
      model: 'gpt-5.2',
      effort: 'high',
      providerBackendId: 'codex-native',
      selectedFastMode: 'on',
      configuredRuntimeSettings: {},
    },
    { name: 'legacy', providerId: 'opencode', model: 'legacy/model', effort: 'high' },
  ] as ResolvedTeamMember[];

function readDrafts(host: HTMLElement) {
  const text = host.querySelector('[data-testid="drafts"]')?.textContent;
  if (typeof text !== 'string') throw new Error('Expected rendered drafts');
  return JSON.parse(text);
}

describe('EditTeamDialog canonical settings', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.mocked(api.teams.getSavedRequest).mockReset();
    vi.unstubAllGlobals();
  });

  async function setup(
    teamName = 'sandbox-team',
    strict = false,
    currentLeadPrompt?: string,
    savedDisplayName?: string | null,
    isTeamAlive = false
  ) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const members = isTeamAlive ? sourceMembers().slice(0, 1) : sourceMembers();
    const render = async (
      currentMembers = members,
      open = true,
      nextLeadPrompt = currentLeadPrompt,
      nextSavedDisplayName = savedDisplayName,
      nextName = 'Sandbox'
    ) => {
      await act(() => {
        const dialog = React.createElement(EditTeamDialog, {
          open,
          teamName,
          currentName: nextName,
          savedDisplayName: nextSavedDisplayName,
          currentDescription: '',
          currentColor: 'blue',
          currentLeadPrompt: nextLeadPrompt,
          currentMembers,
          onClose,
          onSaved,
          onChangeLeadRuntime: vi.fn(),
          isTeamAlive,
          leadMember: {
            name: 'team-lead',
            providerId: isTeamAlive ? 'anthropic' : 'opencode',
          } as ResolvedTeamMember,
        });
        root.render(strict ? React.createElement(React.StrictMode, null, dialog) : dialog);
        return Promise.resolve();
      });
    };
    const click = async (text: string) => {
      const button = Array.from(host.querySelectorAll('button')).find(
        (b) => b.textContent === text
      );
      expect(button).toBeTruthy();
      await act(() => Promise.resolve(button!.click()));
    };
    await render();
    return { host, root, render, click, members, onClose, onSaved };
  }

  it('shows canonical 5.3, inherited blanks and legacy fallback without changing effective display data', async () => {
    const { host, root, members } = await setup();
    try {
      const drafts = readDrafts(host);
      expect(drafts[1].model).toBe('zai-coding-plan/glm-5.3');
      expect(drafts[2]).toMatchObject({ model: '' });
      for (const key of ['providerId', 'effort', 'providerBackendId', 'fastMode']) {
        expect(drafts[2][key]).toBeUndefined();
      }
      expect(drafts[3]).toMatchObject({
        providerId: 'opencode',
        model: 'legacy/model',
        effort: 'high',
      });
      expect(members[1].model).toBe('zai-coding-plan/glm-5.2');
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('saving another member role preserves canonical and inherited settings in the actual replace payload', async () => {
    const { root, click } = await setup();
    try {
      await click('change-member-role');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      const payload = vi.mocked(api.teams.replaceMembers).mock.calls[0][1];
      expect(payload.members[0]).toMatchObject({ name: 'other', role: 'Developer' });
      expect(payload.members[1]).toMatchObject({ model: 'zai-coding-plan/glm-5.3' });
      expect(payload.members[2]).toEqual({ name: 'inherited', role: undefined });
      expect(payload.members[3]).toMatchObject({ model: 'legacy/model' });
      expect(api.teams.updateConfig).toHaveBeenCalledWith('sandbox-team', {
        name: 'Sandbox',
        description: '',
        color: 'blue',
      });
      expect(api.teams.restartMember).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('does not replace unchanged canonical roster for a settings-only save', async () => {
    const { root, click } = await setup();
    try {
      await click('Save');
      expect(api.teams.updateConfig).toHaveBeenCalledOnce();
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  function hostSource() {
    return {
      teamName: 'host-team:TEST-edit-owner',
      savedSettingsFingerprint: 'a'.repeat(64),
      displayName: 'Sandbox',
      description: '',
      color: 'blue',
      cwd: '/TEST-workspace',
      prompt: 'TEST retained prompt',
      projectContextMode: 'per_project' as const,
      language: 'ru',
      worktree: 'TEST-worktree',
      extraCliArgs: '--TEST-option',
      skipPermissions: false,
      limitContext: false,
      members: [
        { name: 'other', role: 'Reviewer' },
        { name: 'zai-one', providerId: 'opencode' as const, model: 'zai-coding-plan/glm-5.3' },
        { name: 'inherited' },
        {
          name: 'legacy',
          providerId: 'opencode' as const,
          model: 'legacy/model',
          effort: 'high' as const,
        },
      ],
    };
  }

  it('rejects a changed saved name after live dialog props refresh', async () => {
    const saved = {
      ...hostSource(),
      displayName: 'host-team:original',
      members: hostSource().members.slice(0, 1),
    };
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, host, click, render, members, onClose } = await setup(
      saved.teamName,
      false,
      undefined,
      saved.displayName,
      true
    );
    try {
      await click('change-member-role');
      const changed = { ...saved, displayName: 'host-team:changed' };
      vi.mocked(api.teams.getSavedRequest).mockResolvedValue(changed);
      await render(members, true, undefined, changed.displayName);
      await click('Save');
      expect(host.textContent).toContain('Team settings changed while this dialog was open');
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('retries a live member update from a confirmed config checkpoint', async () => {
    const saved = {
      ...hostSource(),
      displayName: 'Sandbox',
      members: hostSource().members.slice(0, 1),
    };
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    vi.mocked(api.teams.updateConfig).mockImplementationOnce(async () => {
      vi.mocked(api.teams.getSavedRequest).mockResolvedValue({ ...saved, displayName: 'Renamed' });
      return { name: 'Renamed' };
    });
    vi.mocked(api.teams.updateMemberSettings)
      .mockResolvedValueOnce({ outcome: 'target_conflict' } as never)
      .mockResolvedValueOnce({ outcome: 'completed', effect: 'member_restart_started' } as never);
    const { root, host, click, render, members, onClose } = await setup(
      saved.teamName,
      false,
      undefined,
      saved.displayName,
      true
    );
    try {
      await click('change-member-role');
      const nameInput = host.querySelector<HTMLInputElement>('#edit-team-name')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          nameInput,
          'Renamed'
        );
        nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('Save');
      expect(api.teams.updateConfig).toHaveBeenCalledOnce();
      expect(api.teams.updateMemberSettings).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      await click('Save');
      expect(api.teams.updateConfig).toHaveBeenCalledOnce();
      expect(api.teams.updateMemberSettings).toHaveBeenCalledOnce();
      await render(members, true, undefined, 'Renamed', 'Renamed');
      await click('Save');
      expect(api.teams.updateConfig).toHaveBeenCalledOnce();
      expect(api.teams.updateMemberSettings).toHaveBeenCalledTimes(2);
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('rejects a changed saved prompt after live dialog props refresh', async () => {
    const saved = {
      ...hostSource(),
      displayName: 'Sandbox',
      prompt: 'Original prompt',
      members: hostSource().members.slice(0, 1),
    };
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, host, click, render, members, onClose } = await setup(
      saved.teamName,
      false,
      saved.prompt,
      saved.displayName,
      true
    );
    try {
      await click('change-member-role');
      vi.mocked(api.teams.getSavedRequest).mockResolvedValue({
        ...saved,
        prompt: 'Changed prompt',
      });
      await render(members, true, 'Changed prompt');
      await click('Save');
      expect(host.textContent).toContain('Team settings changed while this dialog was open');
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('saves a shared-history imported Host team with a human-readable name', async () => {
    const saved = { ...hostSource(), displayName: 'host-team:TEST-edit-owner' };
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, click, onClose } = await setup(
      saved.teamName,
      false,
      undefined,
      saved.displayName
    );
    try {
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(vi.mocked(api.teams.replaceMembers).mock.calls[0][1].configuration).toMatchObject({
        expectedRevision: saved.savedSettingsFingerprint,
        savedSettings: { displayName: 'Sandbox' },
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('compares the saved imported name independently of its displayed fallback', async () => {
    const saved = { ...hostSource(), displayName: 'host-team:TEST-edit-owner' };
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const baseline = {
      name: 'Imported team',
      savedDisplayName: saved.displayName,
      description: '',
      color: 'blue',
      members: sourceMembers(),
    };
    const submission = createEditTeamHostSubmission({
      teams: api.teams,
      teamName: saved.teamName,
      baseline,
      isCurrent: () => true,
    });
    await submission.submit({
      name: baseline.name,
      description: '',
      color: 'blue',
      members: saved.members,
    });
    expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
    expect(vi.mocked(api.teams.replaceMembers).mock.calls[0][1].configuration).toMatchObject({
      expectedRevision: saved.savedSettingsFingerprint,
      savedSettings: { displayName: 'Imported team' },
    });

    vi.mocked(api.teams.replaceMembers).mockClear();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue({ ...saved, displayName: 'Changed' });
    const stale = createEditTeamHostSubmission({
      teams: api.teams,
      teamName: saved.teamName,
      baseline,
      isCurrent: () => true,
    });
    await expect(
      stale.submit({ name: baseline.name, description: '', color: 'blue', members: saved.members })
    ).rejects.toMatchObject({ code: 'saved-config-changed' });
    expect(api.teams.replaceMembers).not.toHaveBeenCalled();
  });

  it('retries failed Host hydration on explicit Save without losing the edited draft', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest)
      .mockRejectedValueOnce(new Error('TEST Host temporarily unavailable'))
      .mockRejectedValueOnce(new Error('TEST Host still unavailable'))
      .mockResolvedValue(saved);
    const { root, click, host, onClose } = await setup(saved.teamName);
    try {
      await click('change-member-role');
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledTimes(2);
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(host.textContent).toContain('TEST Host still unavailable');
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledTimes(3);
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      const [target, request] = vi.mocked(api.teams.replaceMembers).mock.calls[0];
      expect(target).toBe(saved.teamName);
      expect(request.configuration?.expectedRevision).toBe(saved.savedSettingsFingerprint);
      expect(request.members[0]).toMatchObject({ name: 'other', role: 'Developer' });
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('does not retry failed Host hydration after the original context epoch changes', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest)
      .mockRejectedValueOnce(new Error('TEST Host temporarily unavailable'))
      .mockResolvedValue(saved);
    const { root, click, host } = await setup(saved.teamName);
    try {
      await click('change-member-role');
      invalidateContextScopedRequestEpoch();
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
      expect(host.textContent).toContain('result is unknown');
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('joins a pending hydration retry and refuses both waiting saves after the dialog retires', async () => {
    const saved = hostSource();
    let resolve: ((value: typeof saved) => void) | undefined;
    vi.mocked(api.teams.getSavedRequest)
      .mockRejectedValueOnce(new Error('TEST Host temporarily unavailable'))
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        })
      );
    let current = true;
    const submission = createEditTeamHostSubmission({
      teams: api.teams,
      teamName: saved.teamName,
      baseline: { name: 'Sandbox', description: '', color: 'blue', members: sourceMembers() },
      isCurrent: () => current,
    });
    await Promise.resolve();
    const values = { name: 'Sandbox', description: '', color: 'blue', members: saved.members };
    const pending = Promise.allSettled([submission.submit(values), submission.submit(values)]);
    const readCount = vi.mocked(api.teams.getSavedRequest).mock.calls.length;
    current = false;
    resolve?.(saved);
    const results = await pending;
    expect(readCount).toBe(2);
    expect(results).toEqual(
      [0, 1].map(() => ({
        status: 'rejected',
        reason: expect.objectContaining({
          code: 'context-changed',
        }),
      }))
    );
    expect(api.teams.replaceMembers).not.toHaveBeenCalled();
  });

  it('saves Host settings and edited roles through one original-revision roster CAS without legacy mutations', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, click } = await setup(saved.teamName, true);
    try {
      await click('change-member-role');
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      const [target, payload] = vi.mocked(api.teams.replaceMembers).mock.calls[0];
      expect(target).toBe(saved.teamName);
      expect(payload.configuration).toMatchObject({
        expectedRevision: saved.savedSettingsFingerprint,
        savedSettings: {
          cwd: saved.cwd,
          prompt: saved.prompt,
          skipPermissions: false,
          limitContext: false,
          displayName: 'Sandbox',
          description: '',
          color: 'blue',
        },
      });
      expect(payload.members[0]).toMatchObject({ name: 'other', role: 'Developer' });
      expect(payload.members[1].model).toBe('zai-coding-plan/glm-5.3');
      expect(payload.members[2]).toEqual({ name: 'inherited', role: undefined });
      expect(payload.command?.commandId).toBe(payload.command?.idempotencyKey);
      expect(payload.command?.commandId).toBeTruthy();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
      expect(api.teams.restartMember).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('retries Host funding after an accepted save without repeating its command or closing early', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, click, host, onSaved, onClose } = await setup(saved.teamName);
    try {
      vi.mocked(api.gatewayProvider.reconcileGatewayDraftBindings).mockRejectedValueOnce(
        new Error('TEST funding unavailable')
      );
      await click('change-member-role');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      const [target, command] = vi.mocked(api.teams.replaceMembers).mock.calls[0];
      expect(target).toBe(saved.teamName);
      expect(command.configuration?.expectedRevision).toBe(saved.savedSettingsFingerprint);
      expect(command.command?.commandId).toBe(command.command?.idempotencyKey);
      expect(command.members[0]).toMatchObject({ name: 'other', role: 'Developer' });
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(host.textContent).toContain('TEST funding unavailable');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
      expect(api.gatewayProvider.reconcileGatewayDraftBindings).toHaveBeenCalledTimes(2);
      expect(onSaved).toHaveBeenCalledOnce();
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('refuses Host completion and funding retry after the captured epoch changes', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, click, host, onSaved, onClose } = await setup(saved.teamName);
    let release!: () => void;
    try {
      vi.mocked(api.gatewayProvider.reconcileGatewayDraftBindings).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve;
        })
      );
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      invalidateContextScopedRequestEpoch();
      await act(async () => {
        release();
      });
      expect(host.textContent).toContain('result is unknown');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(api.gatewayProvider.reconcileGatewayDraftBindings).toHaveBeenCalledOnce();
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('does not finish or lock a reopened Host dialog when its retired funding request settles', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const { root, click, render, host, members, onSaved, onClose } = await setup(saved.teamName);
    let release!: () => void;
    try {
      vi.mocked(api.gatewayProvider.reconcileGatewayDraftBindings).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve;
        })
      );
      await click('change-member-role');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      await render(members, false);
      await render(members, true);
      await act(async () => {
        release();
      });
      expect(api.teams.getSavedRequest).toHaveBeenCalledTimes(2);
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(readDrafts(host)[0]).toMatchObject({
        roleSelection: '__custom__',
        customRole: 'Reviewer',
      });
      expect(host.textContent).not.toContain('Save outcome is unavailable');
      const save = Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent === 'Save'
      );
      expect(save?.disabled).toBe(false);
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('retries only Host refresh after accepted roster and funding acknowledgement', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const replace = vi.mocked(api.teams.replaceMembers).mockReset().mockResolvedValue(undefined);
    const funding = vi
      .mocked(api.gatewayProvider.listGatewayBindings)
      .mockReset()
      .mockResolvedValue([]);
    const reconcile = vi
      .mocked(api.gatewayProvider.reconcileGatewayDraftBindings)
      .mockReset()
      .mockResolvedValue(undefined);
    const { root, host, click, onSaved, onClose } = await setup(saved.teamName);
    const refresh = Promise.withResolvers<void>();
    try {
      funding.mockClear();
      reconcile.mockClear();
      onSaved.mockRejectedValueOnce(new Error('TEST accepted Host refresh unavailable'));
      await click('change-member-role');
      await click('Save');
      expect(replace).toHaveBeenCalledOnce();
      expect(reconcile).toHaveBeenCalledOnce();
      expect(funding).toHaveBeenCalledExactlyOnceWith(saved.teamName);
      expect(onSaved).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      expect(host.textContent).toContain('TEST accepted Host refresh unavailable');
      const accepted = structuredClone(replace.mock.calls);
      const acknowledged = structuredClone(reconcile.mock.calls);
      onSaved.mockImplementationOnce(() => refresh.promise);
      await click('Save');
      expect(onSaved).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();
      expect(replace.mock.calls).toEqual(accepted);
      expect(reconcile.mock.calls).toEqual(acknowledged);
      expect(funding).toHaveBeenCalledOnce();
      await act(async () => {
        refresh.resolve(undefined);
        await Promise.resolve();
      });
      expect(onClose).toHaveBeenCalledOnce();
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        refresh.resolve(undefined);
        root.unmount();
        await Promise.resolve();
      });
    }
  });

  it('preserves the immutable Host retry when live props acknowledge an unresolved write', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    const firstReply = Promise.withResolvers<void>();
    const replace = vi
      .mocked(api.teams.replaceMembers)
      .mockReset()
      .mockResolvedValue(undefined)
      .mockReturnValueOnce(firstReply.promise)
      .mockRejectedValueOnce(new HostTeamOperationError('hold', 'unknown'));
    const funding = vi
      .mocked(api.gatewayProvider.listGatewayBindings)
      .mockReset()
      .mockResolvedValue([]);
    const reconcile = vi
      .mocked(api.gatewayProvider.reconcileGatewayDraftBindings)
      .mockReset()
      .mockResolvedValue(undefined);
    const { root, host, click, render, members, onSaved, onClose } = await setup(saved.teamName);
    try {
      funding.mockClear();
      reconcile.mockClear();
      await click('change-member-role');
      await click('Save');
      expect(replace).toHaveBeenCalledOnce();
      const original = structuredClone(replace.mock.calls[0]);
      const originalDrafts = structuredClone(
        vi.mocked(MembersEditorSection).mock.lastCall![0].members
      );
      expect(original[1].command?.commandId).toBe(original[1].command?.idempotencyKey);
      expect(original[1].configuration?.expectedRevision).toBe(saved.savedSettingsFingerprint);
      const acknowledgedMembers = members.map((member, index) =>
        index === 0 ? { ...member, role: 'Developer' } : member
      );
      await render(acknowledgedMembers);
      await act(async () => {
        firstReply.reject(new HostTeamOperationError('hold', 'unknown'));
        await Promise.resolve();
      });
      expect(reconcile).not.toHaveBeenCalled();
      expect(funding).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await render(
        acknowledgedMembers.map((member, index) =>
          index === 0 ? { ...member, role: 'TEST unrelated newer role' } : member
        )
      );
      await click('Save');
      expect(replace.mock.calls).toEqual([original]);
      expect(host.textContent).toContain('Team settings changed while this dialog was open');
      expect(reconcile).not.toHaveBeenCalled();
      expect(funding).not.toHaveBeenCalled();
      await render(acknowledgedMembers);
      await click('Save');
      expect(replace.mock.calls).toEqual([original, original]);
      expect(reconcile).not.toHaveBeenCalled();
      expect(funding).not.toHaveBeenCalled();
      await act(async () => {
        vi.mocked(MembersEditorSection).mock.lastCall![0].onChange(
          originalDrafts.map((member, index) =>
            index === 0 ? { ...member, model: 'TEST-replacement-after-unknown' } : member
          )
        );
      });
      expect(readDrafts(host)[0].model).toBe('TEST-replacement-after-unknown');
      await click('Save');
      expect(replace.mock.calls).toEqual([original, original]);
      expect(host.textContent).toContain('Retry it with the same settings');
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => {
        vi.mocked(MembersEditorSection).mock.lastCall![0].onChange(originalDrafts);
      });
      await click('Save');
      expect(replace.mock.calls).toEqual([original, original, original]);
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(reconcile).toHaveBeenCalledOnce();
      expect(funding).toHaveBeenCalledExactlyOnceWith(saved.teamName);
      expect(onSaved).toHaveBeenCalledOnce();
      expect(onClose).toHaveBeenCalledOnce();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.removeMember).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root.unmount();
        firstReply.resolve(undefined);
        await Promise.resolve();
      });
    }
  });

  it.each([
    ['changed', '  TEST authored prompt  ', 'TEST authored prompt'],
    ['cleared', '', ''],
    ['unchanged', undefined, 'TEST retained prompt'],
    ['hidden', undefined, 'TEST retained prompt'],
  ] as const)(
    'persists a %s Host lead prompt with the original saved configuration',
    async (state, draft, expected) => {
      const saved = hostSource();
      vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
      const { root, host, click } = await setup(
        saved.teamName,
        false,
        state === 'hidden' ? undefined : saved.prompt
      );
      try {
        const field = host.querySelector<HTMLTextAreaElement>('#edit-team-lead-prompt');
        if (state === 'hidden') expect(field).toBeNull();
        else expect(field?.value).toBe(saved.prompt);
        if (draft !== undefined) {
          await act(async () => {
            const setValue = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              'value'
            )!.set!;
            setValue.call(field, draft);
            field!.dispatchEvent(new Event('input', { bubbles: true }));
            await Promise.resolve();
          });
        }
        await click('Save');
        expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
        const [target, request] = vi.mocked(api.teams.replaceMembers).mock.calls[0];
        expect(target).toBe(saved.teamName);
        expect(request.configuration).toMatchObject({
          expectedRevision: saved.savedSettingsFingerprint,
          savedSettings: {
            prompt: expected,
            projectContextMode: 'per_project',
            language: 'ru',
            cwd: saved.cwd,
            worktree: saved.worktree,
            extraCliArgs: saved.extraCliArgs,
            skipPermissions: false,
            limitContext: false,
          },
        });
        expect(api.teams.updateConfig).not.toHaveBeenCalled();
      } finally {
        await act(() => Promise.resolve(root.unmount()));
      }
    }
  );

  it('refuses a newer saved prompt while the original visible instructions remain open', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue({
      ...saved,
      savedSettingsFingerprint: 'b'.repeat(64),
      prompt: 'TEST concurrent authored instructions',
    });
    const { root, host, click } = await setup(saved.teamName, false, saved.prompt);
    try {
      await click('change-member-role');
      await click('Save');
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLTextAreaElement>('#edit-team-lead-prompt')?.value).toBe(
        saved.prompt
      );
      expect(host.textContent).toContain('saved team configuration changed');
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('retries the original Host prompt after a lost reply and a live saved-prompt update', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    vi.mocked(api.teams.replaceMembers).mockRejectedValueOnce(
      new HostTeamOperationError('hold', 'unknown')
    );
    const { root, host, click, render, members, onClose } = await setup(
      saved.teamName,
      false,
      saved.prompt
    );
    try {
      const prompt = 'TEST authored prompt published before its reply';
      const field = host.querySelector<HTMLTextAreaElement>('#edit-team-lead-prompt');
      expect(field).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
          field,
          prompt
        );
        field!.dispatchEvent(new Event('input', { bubbles: true }));
        await Promise.resolve();
      });
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      const original = structuredClone(vi.mocked(api.teams.replaceMembers).mock.calls[0]!);
      expect(original[1].configuration?.savedSettings?.prompt).toBe(prompt);

      await render(members, true, prompt);
      expect(host.querySelector<HTMLTextAreaElement>('#edit-team-lead-prompt')?.value).toBe(prompt);
      await click('Save');

      expect(api.teams.replaceMembers).toHaveBeenCalledTimes(2);
      expect(vi.mocked(api.teams.replaceMembers).mock.calls[1]).toEqual(original);
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('captures the prompt before hydration and retries only its original command after an unknown result', async () => {
    const saved = hostSource();
    let resolve!: (value: typeof saved) => void;
    vi.mocked(api.teams.getSavedRequest).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    vi.mocked(api.teams.replaceMembers).mockRejectedValueOnce(
      new HostTeamOperationError('hold', 'unknown')
    );
    let current = true;
    const submission = createEditTeamHostSubmission({
      teams: api.teams,
      teamName: saved.teamName,
      baseline: {
        name: 'Sandbox',
        description: '',
        color: 'blue',
        prompt: saved.prompt,
        members: sourceMembers(),
      },
      isCurrent: () => current,
    });
    const values = {
      name: 'Sandbox',
      description: '',
      color: 'blue',
      members: saved.members,
      prompt: '  TEST original authored prompt  ',
    };
    const firstResult = expect(submission.submit(values)).rejects.toMatchObject({
      outcome: 'unknown',
    });
    values.prompt = 'TEST replacement prompt';
    resolve(saved);
    await firstResult;
    expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
    const original = structuredClone(vi.mocked(api.teams.replaceMembers).mock.calls[0]!);
    expect(original[1].configuration?.savedSettings?.prompt).toBe('TEST original authored prompt');
    await expect(submission.submit(values)).rejects.toMatchObject({ code: 'save-unresolved' });
    expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
    values.prompt = '  TEST original authored prompt  ';
    await submission.submit(values);
    expect(vi.mocked(api.teams.replaceMembers).mock.calls[1]).toEqual(original);
    expect(original[0]).toBe(saved.teamName);
    expect(original[1].command?.commandId).toBe(original[1].command?.idempotencyKey);
    expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
    current = false;
    await expect(submission.submit(values)).rejects.toMatchObject({ code: 'context-changed' });
    expect(api.teams.replaceMembers).toHaveBeenCalledTimes(2);
    expect(api.teams.updateConfig).not.toHaveBeenCalled();
  });

  it('retains the original Host save command after response loss and refuses a replacement payload', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    vi.mocked(api.teams.replaceMembers)
      .mockRejectedValueOnce(new Error('TEST outcome unknown'))
      .mockRejectedValueOnce(new Error('TEST outcome still unknown'));
    const { root, click, host, onSaved, onClose } = await setup(saved.teamName);
    try {
      await click('change-member-role');
      await click('Save');
      const first = vi.mocked(api.teams.replaceMembers).mock.calls[0][1];
      await click('Save');
      expect(vi.mocked(api.teams.replaceMembers).mock.calls[1][1]).toEqual(first);
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(host.textContent).toContain('TEST outcome still unknown');
      await click('change-member-runtime');
      expect(readDrafts(host)[0].model).toBe('edited/model');
      await click('Save');
      expect(api.teams.replaceMembers).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain('Retry it with the same settings');
      expect(onSaved).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('does not silently refresh an open Host form to a later owner revision', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest)
      .mockResolvedValueOnce(saved)
      .mockResolvedValue({ ...saved, savedSettingsFingerprint: 'b'.repeat(64) });
    vi.mocked(api.teams.replaceMembers).mockRejectedValueOnce(new Error('TEST stale revision'));
    const { root, click } = await setup(saved.teamName);
    try {
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(
        vi.mocked(api.teams.replaceMembers).mock.calls[0][1].configuration?.expectedRevision
      ).toBe(saved.savedSettingsFingerprint);
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('allows correction after a typed pre-admission refusal while preserving the source revision', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest).mockResolvedValue(saved);
    vi.mocked(api.teams.replaceMembers).mockRejectedValueOnce(
      new HostTeamOperationError('invalid', 'rejected')
    );
    const { root, click } = await setup(saved.teamName);
    try {
      await click('Save');
      const first = vi.mocked(api.teams.replaceMembers).mock.calls[0][1];
      await click('change-member-role');
      await click('Save');
      const corrected = vi.mocked(api.teams.replaceMembers).mock.calls[1][1];
      expect(corrected.command?.commandId).not.toBe(first.command?.commandId);
      expect(corrected.configuration?.expectedRevision).toBe(saved.savedSettingsFingerprint);
      expect(corrected.members[0].role).toBe('Developer');
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('rejects a mismatched Host source without replacing its roster or changing the typed draft', async () => {
    const saved = hostSource();
    vi.mocked(api.teams.getSavedRequest)
      .mockResolvedValueOnce({
        ...saved,
        members: saved.members.map((member) => ({ ...member, role: 'Newer role' })),
      })
      .mockResolvedValue(saved);
    const { root, click, host } = await setup(saved.teamName);
    try {
      await click('change-member-runtime');
      await click('Save');
      await click('Save');
      expect(api.teams.getSavedRequest).toHaveBeenCalledOnce();
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(readDrafts(host)[0].model).toBe('edited/model');
      expect(host.textContent).toContain('saved team configuration changed');
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it('keeps edits made during Host hydration and never dispatches after the dialog unmounts', async () => {
    const saved = hostSource();
    let resolve!: (value: typeof saved) => void;
    vi.mocked(api.teams.getSavedRequest).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const { root, click, host } = await setup(saved.teamName);
    await click('change-member-runtime');
    expect(readDrafts(host)[0].model).toBe('edited/model');
    await click('Save');
    await act(() => Promise.resolve(root.unmount()));
    await act(async () => {
      resolve(saved);
      await Promise.resolve();
    });
    expect(api.teams.replaceMembers).not.toHaveBeenCalled();
    expect(api.teams.updateConfig).not.toHaveBeenCalled();
  });

  it('Cancel discards edits without persistence and reopening restores canonical settings', async () => {
    const { root, host, click, render, members, onClose } = await setup();
    try {
      await click('change-member-runtime');
      await click('Cancel');
      expect(onClose).toHaveBeenCalledOnce();
      expect(api.teams.updateConfig).not.toHaveBeenCalled();
      expect(api.teams.replaceMembers).not.toHaveBeenCalled();
      await render(members, false);
      await render();
      const drafts = readDrafts(host);
      expect(drafts[0].model).toBe('');
      expect(drafts[1].model).toBe('zai-coding-plan/glm-5.3');
    } finally {
      await act(() => Promise.resolve(root.unmount()));
    }
  });

  it.each(['canonical', 'effective'] as const)(
    'handles %s source changes while a draft is open',
    async (change) => {
      const { root, host, click, render, members } = await setup();
      try {
        await click('change-member-role');
        const refreshed = members.map((member) =>
          member.name !== 'zai-one'
            ? member
            : {
                ...member,
                ...(change === 'canonical'
                  ? {
                      configuredRuntimeSettings: {
                        providerId: 'opencode' as const,
                        model: 'new/canonical',
                      },
                    }
                  : { model: 'new/effective' }),
              }
        );
        await render(refreshed);
        await click('Save');
        if (change === 'canonical') {
          expect(api.teams.updateConfig).not.toHaveBeenCalled();
          expect(api.teams.replaceMembers).not.toHaveBeenCalled();
          expect(host.textContent).toContain('Team settings changed while this dialog was open');
        } else {
          expect(api.teams.replaceMembers).toHaveBeenCalledOnce();
          expect(vi.mocked(api.teams.replaceMembers).mock.calls[0][1].members[1].model).toBe(
            'zai-coding-plan/glm-5.3'
          );
        }
      } finally {
        await act(() => Promise.resolve(root.unmount()));
      }
    }
  );
});
