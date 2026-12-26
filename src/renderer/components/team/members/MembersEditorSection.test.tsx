import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { AddMemberDialog } from '@renderer/components/team/dialogs/AddMemberDialog';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@features/gateway-provider/renderer', () => ({
  useGatewayMemberBindings: () => ({
    pending: false,
    run: async (operation: () => Promise<void>) => operation(),
    markSaved: vi.fn(),
  }),
}));
vi.mock('@renderer/hooks/useOpenCodePassiveStatusPrefetch', () => ({
  useOpenCodePassiveStatusPrefetch: () => undefined,
}));

vi.mock('@renderer/components/ui/button', () => ({
  Button: React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
    function MockButton({ children, ...props }, ref) {
      return React.createElement('button', { ...props, ref, type: 'button' }, children);
    }
  ),
}));

vi.mock('@renderer/components/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    onCheckedChange,
    ...props
  }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'checked' | 'onChange'> & {
    checked?: boolean | 'indeterminate';
    onCheckedChange?: (value: boolean | 'indeterminate') => void;
  }) =>
    React.createElement('input', {
      ...props,
      checked: checked === true,
      'data-state':
        checked === 'indeterminate' ? 'indeterminate' : checked ? 'checked' : 'unchecked',
      type: 'checkbox',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        onCheckedChange?.(event.target.checked),
    }),
}));

vi.mock('@renderer/components/ui/label', () => ({
  Label: ({
    children,
    ...props
  }: React.LabelHTMLAttributes<HTMLLabelElement> & { children: React.ReactNode }) =>
    React.createElement('label', props, children),
}));

vi.mock('../dialogs/MembersJsonEditor', () => ({
  MembersJsonEditor: ({
    value,
    onChange,
    error,
  }: {
    value: string;
    onChange: (value: string) => void;
    error?: string | null;
  }) =>
    React.createElement('textarea', {
      'data-testid': 'members-json-editor',
      'data-error': error ?? '',
      value,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value),
    }),
}));

vi.mock('./MemberDraftRow', () => ({
  MemberDraftRow: ({
    member,
    onWorktreeIsolationChange,
    onRemove,
    onRestore,
    onModelChange,
    onProviderChange,
    onRuntimeSelectionChange,
    agentTeamsMcpLocked,
    hideActionButton,
    providerDisabledReasonById,
  }: {
    member: {
      id: string;
      name: string;
      isolation?: 'worktree';
      model?: string;
      effort?: string;
      mcpPolicy?: { mode?: string };
      removedAt?: number | string | null;
    };
    onWorktreeIsolationChange?: (id: string, enabled: boolean) => void;
    onRemove?: (id: string) => void;
    onRestore?: (id: string) => void;
    onModelChange?: (id: string, model: string) => void;
    onProviderChange?: (id: string, providerId: TeamProviderId) => void;
    onRuntimeSelectionChange?: (id: string, providerId: TeamProviderId, model: string) => void;
    agentTeamsMcpLocked?: boolean;
    hideActionButton?: boolean;
    providerDisabledReasonById?: Record<string, string>;
  }) =>
    React.createElement(
      'div',
      null,
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': `member-${member.name}`,
          'data-isolation': member.isolation ?? '',
          'data-mcp-policy': member.mcpPolicy?.mode ?? '',
          'data-agent-teams-mcp-locked': agentTeamsMcpLocked ? 'true' : 'false',
          'data-removed': member.removedAt ? 'true' : 'false',
          'data-disabled-providers': JSON.stringify(providerDisabledReasonById ?? {}),
          onClick: () => onWorktreeIsolationChange?.(member.id, member.isolation !== 'worktree'),
        },
        member.name
      ),
      hideActionButton
        ? null
        : React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': `remove-${member.name}`,
              onClick: () => onRemove?.(member.id),
            },
            'remove'
          ),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': `restore-${member.name}`,
          onClick: () => onRestore?.(member.id),
        },
        'restore'
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': `provider-${member.name}`,
          onClick: () => onProviderChange?.(member.id, 'opencode'),
        },
        'select OpenCode'
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': `native-${member.name}`,
          onClick: () => onRuntimeSelectionChange?.(member.id, 'opencode', 'native-only'),
        },
        'select GetTok model'
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': `model-${member.name}`,
          'data-model': member.model ?? '',
          'data-effort': member.effort ?? '',
          onClick: () => onModelChange?.(member.id, 'claude-haiku-4-5-20251001'),
        },
        'select haiku'
      )
    ),
}));

import { MembersEditorSection } from './MembersEditorSection';
import { createMemberDraft } from './membersEditorUtils';

import type { MemberDraft } from './membersEditorTypes';
import type { CliProviderStatus, TeamProviderId } from '@shared/types';

const mountedRoots: ReturnType<typeof createRoot>[] = [];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

function renderMembersEditor(props: {
  members: MemberDraft[];
  teammateWorktreeDefault?: boolean;
  worktreeIsolationDisabledReason?: string | null;
  onChange?: (members: MemberDraft[]) => void;
  softDeleteMembers?: boolean;
  inheritedProviderId?: TeamProviderId;
  defaultProviderId?: TeamProviderId;
  inheritedEffort?: React.ComponentProps<typeof MembersEditorSection>['inheritedEffort'];
  limitContext?: boolean;
  runtimeProviderStatusById?: ReadonlyMap<TeamProviderId, CliProviderStatus>;
  singleMemberMode?: boolean;
  leadRuntimeSettingsOnly?: boolean;
  gatewayBindings?: React.ComponentProps<typeof MembersEditorSection>['gatewayBindings'];
}): {
  host: HTMLDivElement;
  onChange: ReturnType<typeof vi.fn>;
  rerender: (members: MemberDraft[]) => void;
} {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  const onChange = props.onChange ?? vi.fn();

  const render = (members: MemberDraft[]): void => {
    root.render(
      <TooltipProvider>
        <MembersEditorSection
          members={members}
          onChange={onChange}
          showWorktreeIsolationControls
          teammateWorktreeDefault={props.teammateWorktreeDefault}
          worktreeIsolationDisabledReason={props.worktreeIsolationDisabledReason}
          softDeleteMembers={props.softDeleteMembers}
          inheritedProviderId={props.inheritedProviderId}
          defaultProviderId={props.defaultProviderId}
          inheritedEffort={props.inheritedEffort}
          limitContext={props.limitContext}
          runtimeProviderStatusById={props.runtimeProviderStatusById}
          singleMemberMode={props.singleMemberMode}
          leadRuntimeSettingsOnly={props.leadRuntimeSettingsOnly}
          gatewayBindings={props.gatewayBindings}
          identityLockReason="locked"
          draftKeyPrefix="worktree-test"
        />
      </TooltipProvider>
    );
  };

  act(() => {
    render(props.members);
  });

  return {
    host,
    onChange: onChange as ReturnType<typeof vi.fn>,
    rerender: (members: MemberDraft[]) => {
      act(() => render(members));
    },
  };
}

function openSettingsMenu(host: HTMLElement): void {
  if (document.body.querySelector('[role="menu"]')) return;
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!trigger) throw new Error('Roster settings trigger not found');
  act(() => {
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
  });
  if (!document.body.querySelector('[role="menu"]')) {
    throw new Error('Roster settings menu did not open');
  }
}

function masterWorktreeCheckbox(host: HTMLElement): HTMLElement {
  openSettingsMenu(host);
  const checkbox = document.body.querySelector<HTMLElement>(
    '[role="menuitemcheckbox"][aria-describedby]'
  );
  if (!checkbox) throw new Error('Master worktree menu item not found');
  return checkbox;
}

function masterAgentTeamsMcpCheckbox(host: HTMLElement): HTMLElement {
  openSettingsMenu(host);
  const checkbox = Array.from(
    document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')
  ).find((item) => item.textContent?.includes('Agent Teams MCP only'));
  if (!checkbox) throw new Error('Master Agent Teams MCP menu item not found');
  return checkbox;
}

function addMemberButton(host: HTMLElement): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (element) => element.getAttribute('aria-label') === 'Add member'
  );
  if (!button) {
    throw new Error('Add member button not found');
  }
  return button;
}

function editJsonButton(host: HTMLElement): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (element) => element.getAttribute('aria-label') === 'Edit as JSON'
  );
  if (!button) {
    throw new Error('Edit as JSON button not found');
  }
  return button;
}

afterEach(() => {
  for (const root of mountedRoots.splice(0)) {
    act(() => root.unmount());
  }
  document.body.innerHTML = '';
});

it('submits one member through the unique action while the editor has another Add member button', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  const onAdd = vi.fn();
  await act(async () => {
    root.render(
      <TooltipProvider>
        <AddMemberDialog
          open
          teamName="TEST-submit-target"
          existingNames={[]}
          onClose={vi.fn()}
          onAdd={onAdd}
        />
      </TooltipProvider>
    );
  });
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const sameNamedButtons = [...dialog.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === 'Add member'
  );
  expect(sameNamedButtons).toHaveLength(2);
  const submit = dialog.querySelectorAll<HTMLButtonElement>('[data-testid="add-members-submit"]');
  expect(submit).toHaveLength(1);
  expect(sameNamedButtons).toContain(submit[0]);
  expect(submit[0]).not.toBe(dialog.querySelector('button[aria-label="Add member"]'));
  expect(submit[0].disabled).toBe(false);
  expect(onAdd).not.toHaveBeenCalled();
  await act(async () => submit[0].click());
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(
    [expect.objectContaining({ name: 'atlas' })],
    expect.any(Function)
  );
  expect(dialog.querySelectorAll('[data-testid="member-atlas"]')).toHaveLength(1);
});

describe('MembersEditorSection runtime model selection', () => {
  it.each(['anthropic', 'opencode'] as const)(
    'commits a GetTok provider and model together from an existing %s member',
    (providerId) => {
      const edited = createMemberDraft({
        id: 'edited',
        name: 'alice',
        providerId,
        model: 'old-model',
        fastMode: 'on',
      });
      const retained = createMemberDraft({ id: 'retained', name: 'bob', providerId: 'codex' });
      const { host, onChange } = renderMembersEditor({ members: [edited, retained] });
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="native-alice"]')!.click());
      expect(onChange).toHaveBeenCalledOnce();
      const next = onChange.mock.calls[0][0] as MemberDraft[];
      expect(next[0]).toMatchObject({ providerId: 'opencode', model: 'native-only' });
      expect(next[0].fastMode).toBe(providerId === 'opencode' ? 'on' : undefined);
      expect(next[1]).toBe(retained);
    }
  );
  it('keeps the effective inherited provider enabled for lead runtime settings', () => {
    const draft = createMemberDraft({ id: 'lead', name: 'lead', originalName: 'lead' });
    const { host } = renderMembersEditor({
      members: [draft],
      inheritedProviderId: 'codex',
      leadRuntimeSettingsOnly: true,
      singleMemberMode: true,
    });

    expect(
      JSON.parse(
        host
          .querySelector('[data-testid="member-lead"]')
          ?.getAttribute('data-disabled-providers') ?? '{}'
      )
    ).toEqual({ anthropic: 'locked', gemini: 'locked', opencode: 'locked' });
  });

  it('preserves per-member controls while hiding roster mutations in single-member mode', () => {
    const draft = createMemberDraft({
      id: 'alice',
      name: 'alice',
      originalName: 'alice',
      model: 'claude-sonnet-4-6',
      isolation: 'worktree',
    });
    const { host, onChange } = renderMembersEditor({ members: [draft], singleMemberMode: true });

    expect(host.querySelector('button[aria-haspopup="menu"]')).toBeNull();
    expect(
      Array.from(host.querySelectorAll('button')).some(
        (button) => button.getAttribute('aria-label') === 'Add member'
      )
    ).toBe(false);
    expect(host.textContent).not.toContain('Members');
    expect(host.querySelector('.overflow-hidden.rounded-md.border')).toBeNull();

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-alice"]')?.click());
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'alice', name: 'alice', isolation: undefined }),
    ]);
    onChange.mockClear();
    expect(host.querySelector('[data-testid="remove-alice"]')).toBeNull();
  });

  it('clears stale teammate effort immediately when selecting a model without effort support', () => {
    const { host, onChange } = renderMembersEditor({
      inheritedProviderId: 'anthropic',
      inheritedEffort: 'medium',
      members: [
        createMemberDraft({
          id: 'alice',
          name: 'alice',
          providerId: 'anthropic',
          model: 'claude-sonnet-5',
          effort: 'medium',
        }),
      ],
      runtimeProviderStatusById: new Map([['anthropic', anthropicStatusWithHaikuWithoutEffort()]]),
    });

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="model-alice"]')?.click();
    });

    const nextMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    expect(nextMembers[0]).toMatchObject({
      id: 'alice',
      model: 'claude-haiku-4-5-20251001',
      effort: undefined,
    });
  });

  it.each([
    { bound: true, explicit: true },
    { bound: true, explicit: false },
    { bound: false, explicit: true },
  ])(
    'validates Gemini JSON imports against the active gateway binding ($bound/$explicit)',
    async ({ bound, explicit }) => {
      const { host, onChange } = renderMembersEditor({
        members: [createMemberDraft({ id: 'alice', name: 'alice', providerId: 'anthropic' })],
        inheritedProviderId: 'gemini',
        gatewayBindings: {
          boundMemberNames: new Set(bound ? ['alice'] : []),
          pending: false,
          error: null,
          refresh: vi.fn(async () => undefined),
        },
      });
      await act(async () => {
        editJsonButton(host).click();
        await Promise.resolve();
      });
      const editor = host.querySelector<HTMLTextAreaElement>(
        '[data-testid="members-json-editor"]'
      )!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(
          editor,
          JSON.stringify([{ name: ' alice ', ...(explicit ? { providerId: 'gemini' } : {}) }])
        );
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        await Promise.resolve();
      });
      if (bound) {
        expect(onChange).not.toHaveBeenCalled();
        expect(editor.getAttribute('data-error')).toContain('Unbind the gateway');
      } else {
        expect(onChange).toHaveBeenCalledOnce();
        expect(editor.getAttribute('data-error')).toBe('');
      }
    }
  );

  it('clears stale teammate effort imported through the JSON editor', async () => {
    const { host, onChange } = renderMembersEditor({
      inheritedProviderId: 'anthropic',
      inheritedEffort: 'medium',
      members: [createMemberDraft({ id: 'alice', name: 'alice' })],
      runtimeProviderStatusById: new Map([['anthropic', anthropicStatusWithHaikuWithoutEffort()]]),
    });

    await act(async () => {
      editJsonButton(host).click();
      await Promise.resolve();
    });

    const editor = host.querySelector<HTMLTextAreaElement>('[data-testid="members-json-editor"]')!;
    const textareaValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    await act(async () => {
      textareaValueSetter?.call(
        editor,
        JSON.stringify([
          {
            name: 'alice',
            providerId: 'anthropic',
            model: 'claude-haiku-4-5-20251001',
            effort: 'medium',
          },
        ])
      );
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    const nextMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    expect(nextMembers[0]).toMatchObject({
      name: 'alice',
      providerId: 'anthropic',
      model: 'claude-haiku-4-5-20251001',
      effort: undefined,
    });
  });
});

describe('MembersEditorSection worktree master checkbox', () => {
  it('shows the bulk worktree control when at least one member is active', () => {
    const alice = createMemberDraft({ id: 'alice', name: 'alice' });
    const removedAlice = { ...alice, removedAt: Date.now() };
    const { host, rerender } = renderMembersEditor({ members: [removedAlice] });

    openSettingsMenu(host);
    expect(document.body.querySelector('[role="menuitemcheckbox"][aria-describedby]')).toBeNull();
    expect(masterAgentTeamsMcpCheckbox(host)).toBeTruthy();

    rerender([alice]);

    expect(masterWorktreeCheckbox(host)).toBeTruthy();
  });

  it('renders indeterminate when only some active members use worktrees', () => {
    const { host } = renderMembersEditor({
      members: [
        createMemberDraft({ id: 'alice', name: 'alice' }),
        createMemberDraft({ id: 'bob', name: 'bob', isolation: 'worktree' }),
      ],
      teammateWorktreeDefault: true,
    });

    const checkbox = masterWorktreeCheckbox(host);

    expect(checkbox.getAttribute('aria-checked')).toBe('mixed');
    expect(checkbox.dataset.state).toBe('indeterminate');
    expect(checkbox.querySelector('svg.lucide-minus')).not.toBeNull();
  });

  it('renders checked only when all active members use worktrees', () => {
    const { host } = renderMembersEditor({
      members: [
        createMemberDraft({ id: 'alice', name: 'alice', isolation: 'worktree' }),
        createMemberDraft({ id: 'bob', name: 'bob', isolation: 'worktree' }),
      ],
    });

    const checkbox = masterWorktreeCheckbox(host);

    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    expect(checkbox.dataset.state).toBe('checked');
  });

  it('allows bulk clearing but not enabling when Git is unavailable for a mixed roster', () => {
    const { host, onChange } = renderMembersEditor({
      members: [
        createMemberDraft({ id: 'alice', name: 'alice' }),
        createMemberDraft({ id: 'bob', name: 'bob', isolation: 'worktree' }),
      ],
      worktreeIsolationDisabledReason: 'Git is unavailable',
    });

    const checkbox = masterWorktreeCheckbox(host);
    expect(checkbox.dataset.state).toBe('indeterminate');
    expect(checkbox.getAttribute('data-disabled')).toBeNull();
    act(() => checkbox.click());

    expect(
      (onChange.mock.calls[0]?.[0] as MemberDraft[]).map((member) => member.isolation)
    ).toEqual([undefined, undefined]);
  });

  it('keeps enabling disabled and announces the reason on its keyboard-focusable control', () => {
    const { host, onChange } = renderMembersEditor({
      members: [createMemberDraft({ id: 'alice', name: 'alice' })],
      worktreeIsolationDisabledReason: 'Git is unavailable',
    });

    const checkbox = masterWorktreeCheckbox(host);
    expect(checkbox.getAttribute('aria-disabled')).toBe('true');
    expect(checkbox.getAttribute('data-disabled')).toBeNull();
    const description = document.getElementById(checkbox.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toContain('Git is unavailable');
    expect(description?.getAttribute('role')).toBeNull();
    act(() => checkbox.focus());
    expect(document.activeElement).toBe(checkbox);
    act(() => checkbox.click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('allows bulk clearing when every member already uses worktrees and Git is unavailable', () => {
    const { host, onChange } = renderMembersEditor({
      members: [createMemberDraft({ id: 'alice', name: 'alice', isolation: 'worktree' })],
      worktreeIsolationDisabledReason: 'Git is unavailable',
    });

    const checkbox = masterWorktreeCheckbox(host);
    expect(checkbox.getAttribute('data-disabled')).toBeNull();
    act(() => checkbox.click());
    expect((onChange.mock.calls[0]?.[0] as MemberDraft[])[0]?.isolation).toBeUndefined();
  });

  it('turns all active members on when clicked from mixed state', () => {
    const { host, onChange } = renderMembersEditor({
      members: [
        createMemberDraft({ id: 'alice', name: 'alice' }),
        createMemberDraft({ id: 'bob', name: 'bob', isolation: 'worktree' }),
      ],
    });

    openSettingsMenu(host);
    act(() => {
      masterWorktreeCheckbox(host).click();
    });

    const nextMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];

    expect(nextMembers.map((member) => member.isolation)).toEqual(['worktree', 'worktree']);
  });
});

function anthropicStatusWithHaikuWithoutEffort(): CliProviderStatus {
  return {
    providerId: 'anthropic',
    displayName: 'Anthropic',
    supported: true,
    authenticated: true,
    authMethod: 'api_key',
    verificationState: 'verified',
    models: ['claude-haiku-4-5-20251001'],
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'anthropic',
      source: 'anthropic-models-api',
      status: 'ready',
      fetchedAt: '2026-07-04T00:00:00.000Z',
      staleAt: '2026-07-04T00:10:00.000Z',
      defaultModelId: 'claude-haiku-4-5-20251001',
      defaultLaunchModel: 'claude-haiku-4-5-20251001',
      diagnostics: {
        configReadState: 'ready',
        appServerState: 'healthy',
      },
      models: [
        {
          id: 'claude-haiku-4-5-20251001',
          launchModel: 'claude-haiku-4-5-20251001',
          displayName: 'Haiku 4.5',
          hidden: false,
          supportedReasoningEfforts: [],
          defaultReasoningEffort: null,
          inputModalities: ['text', 'image'],
          supportsPersonality: false,
          isDefault: true,
          upgrade: false,
          source: 'anthropic-models-api',
        },
      ],
    },
    modelAvailability: [],
    runtimeCapabilities: {
      modelCatalog: { dynamic: true, source: 'anthropic-models-api' },
      reasoningEffort: {
        supported: true,
        values: [],
        configPassthrough: false,
      },
    },
    canLoginFromUi: true,
    capabilities: {
      teamLaunch: true,
      oneShot: true,
      extensions: {
        plugins: { status: 'supported', ownership: 'shared', reason: null },
        mcp: { status: 'supported', ownership: 'shared', reason: null },
        skills: { status: 'supported', ownership: 'shared', reason: null },
        apiKeys: { status: 'supported', ownership: 'shared', reason: null },
      },
    },
  } as CliProviderStatus;
}

describe('MembersEditorSection Agent Teams MCP master checkbox', () => {
  it('renders after the worktree option inside the portaled settings menu', () => {
    const { host } = renderMembersEditor({
      members: [createMemberDraft({ id: 'alice', name: 'alice' })],
    });

    const worktreeCheckbox = masterWorktreeCheckbox(host);
    const mcpCheckbox = masterAgentTeamsMcpCheckbox(host);

    expect(document.body.textContent).toContain('Agent Teams MCP only');
    expect(mcpCheckbox.getAttribute('aria-checked')).toBe('false');
    expect(
      worktreeCheckbox.compareDocumentPosition(mcpCheckbox) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('forces all active members to Agent Teams MCP when enabled', () => {
    const removed = createMemberDraft({
      id: 'removed',
      name: 'removed',
      mcpPolicy: { mode: 'strictAllowlist', serverNames: ['github'] },
      removedAt: Date.now(),
    });
    const { host, onChange } = renderMembersEditor({
      members: [
        createMemberDraft({ id: 'alice', name: 'alice' }),
        createMemberDraft({
          id: 'bob',
          name: 'bob',
          mcpPolicy: { mode: 'inheritScopes', scopes: { user: true, project: false } },
        }),
        removed,
      ],
      softDeleteMembers: true,
    });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });

    const nextMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];

    expect(nextMembers.find((member) => member.id === 'alice')?.mcpPolicy).toEqual({
      mode: 'appOnly',
    });
    expect(nextMembers.find((member) => member.id === 'bob')?.mcpPolicy).toEqual({
      mode: 'appOnly',
    });
    expect(nextMembers.find((member) => member.id === 'removed')?.mcpPolicy).toEqual(
      removed.mcpPolicy
    );
  });

  it('restores previous policies after rerender when disabled', () => {
    const originalMembers = [
      createMemberDraft({ id: 'alice', name: 'alice' }),
      createMemberDraft({
        id: 'bob',
        name: 'bob',
        mcpPolicy: {
          mode: 'strictAllowlist',
          scopes: { user: true, project: false, local: true },
          serverNames: ['github', 'linear'],
        },
      }),
    ];
    const { host, onChange, rerender } = renderMembersEditor({ members: originalMembers });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });
    const lockedMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    rerender(lockedMembers);

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });

    const restoredMembers = onChange.mock.calls[1]?.[0] as MemberDraft[];

    expect(restoredMembers.find((member) => member.id === 'alice')?.mcpPolicy).toBeUndefined();
    expect(restoredMembers.find((member) => member.id === 'bob')?.mcpPolicy).toEqual(
      originalMembers[1].mcpPolicy
    );
  });

  it('gives new members Agent Teams MCP while lock is enabled, then restores them to inherited MCP', () => {
    const { host, onChange, rerender } = renderMembersEditor({
      members: [createMemberDraft({ id: 'alice', name: 'alice' })],
    });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });
    const lockedMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    rerender(lockedMembers);

    act(() => {
      addMemberButton(host).click();
    });

    const withNewMember = onChange.mock.calls[1]?.[0] as MemberDraft[];
    const addedMember = withNewMember.at(-1);
    expect(addedMember?.mcpPolicy).toEqual({ mode: 'appOnly' });

    rerender(withNewMember);
    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });

    const restoredMembers = onChange.mock.calls[2]?.[0] as MemberDraft[];
    expect(
      restoredMembers.find((member) => member.id === addedMember?.id)?.mcpPolicy
    ).toBeUndefined();
  });

  it('keeps the restore map stable when a member is removed while locked', () => {
    const originalMembers = [
      createMemberDraft({
        id: 'alice',
        name: 'alice',
        mcpPolicy: { mode: 'inheritScopes', scopes: { user: false, project: true } },
      }),
      createMemberDraft({
        id: 'bob',
        name: 'bob',
        mcpPolicy: { mode: 'strictAllowlist', serverNames: ['github'] },
      }),
    ];
    const { host, onChange, rerender } = renderMembersEditor({ members: originalMembers });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });
    const lockedMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    rerender(lockedMembers);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="remove-bob"]')?.click();
    });
    const withoutBob = onChange.mock.calls[1]?.[0] as MemberDraft[];
    rerender(withoutBob);

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });

    const restoredMembers = onChange.mock.calls[2]?.[0] as MemberDraft[];
    expect(restoredMembers.map((member) => member.id)).toEqual(['alice']);
    expect(restoredMembers[0]?.mcpPolicy).toEqual(originalMembers[0].mcpPolicy);
  });

  it('forces JSON editor changes through Agent Teams MCP while lock is enabled', async () => {
    const { host, onChange, rerender } = renderMembersEditor({
      members: [createMemberDraft({ id: 'alice', name: 'alice' })],
    });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });
    const lockedMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    rerender(lockedMembers);

    await act(async () => {
      editJsonButton(host).click();
      await Promise.resolve();
    });

    const editor = host.querySelector<HTMLTextAreaElement>('[data-testid="members-json-editor"]')!;
    const textareaValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    await act(async () => {
      textareaValueSetter?.call(
        editor,
        JSON.stringify([
          {
            name: 'alice',
            role: 'developer',
            mcpPolicy: {
              mode: 'strictAllowlist',
              scopes: { user: true, project: true, local: true },
              serverNames: ['github'],
            },
          },
        ])
      );
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    const nextMembers = onChange.mock.calls[1]?.[0] as MemberDraft[];
    expect(nextMembers).toHaveLength(1);
    expect(nextMembers[0]?.mcpPolicy).toEqual({ mode: 'appOnly' });
  });

  it('restores a soft-deleted member policy when that member is restored while locked', () => {
    const originalMembers = [
      createMemberDraft({
        id: 'alice',
        name: 'alice',
        mcpPolicy: { mode: 'inheritScopes', scopes: { user: true, project: false } },
      }),
      createMemberDraft({
        id: 'bob',
        name: 'bob',
        mcpPolicy: { mode: 'strictAllowlist', serverNames: ['github'] },
        removedAt: Date.now(),
      }),
    ];
    const { host, onChange, rerender } = renderMembersEditor({
      members: originalMembers,
      softDeleteMembers: true,
    });

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });
    const lockedMembers = onChange.mock.calls[0]?.[0] as MemberDraft[];
    rerender(lockedMembers);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="restore-bob"]')?.click();
    });
    const restoredDuringLock = onChange.mock.calls[1]?.[0] as MemberDraft[];
    expect(restoredDuringLock.find((member) => member.id === 'bob')?.mcpPolicy).toEqual({
      mode: 'appOnly',
    });
    rerender(restoredDuringLock);

    openSettingsMenu(host);
    act(() => {
      masterAgentTeamsMcpCheckbox(host).click();
    });

    const restoredAfterUnlock = onChange.mock.calls[2]?.[0] as MemberDraft[];
    expect(restoredAfterUnlock.find((member) => member.id === 'alice')?.mcpPolicy).toEqual(
      originalMembers[0].mcpPolicy
    );
    expect(restoredAfterUnlock.find((member) => member.id === 'bob')?.mcpPolicy).toEqual(
      originalMembers[1].mcpPolicy
    );
  });
});

describe('gateway member runtime selection', () => {
  it('composes same-commit provider updates from concurrent participant restores', () => {
    const { host, onChange } = renderMembersEditor({
      members: [
        createMemberDraft({
          id: 'alice-id',
          name: 'alice',
          providerId: 'anthropic',
          model: 'old-a',
        }),
        createMemberDraft({ id: 'bob-id', name: 'bob', providerId: 'anthropic', model: 'old-b' }),
      ],
    });
    onChange.mockClear();
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="provider-alice"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-testid="provider-bob"]')!.click();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    const latest = onChange.mock.calls[1][0] as MemberDraft[];
    expect(latest.find((member) => member.id === 'alice-id')).toMatchObject({
      providerId: 'opencode',
      model: '',
    });
    expect(latest.find((member) => member.id === 'bob-id')).toMatchObject({
      providerId: 'opencode',
      model: '',
    });
  });

  it.each([true, false])(
    'preserves only a bound gateway model when the provider changes (bound=%s)',
    (bound) => {
      const { host, onChange } = renderMembersEditor({
        members: [
          createMemberDraft({
            id: 'member-gateway',
            name: 'alice',
            providerId: 'anthropic',
            model: 'gateway-custom-model',
          }),
        ],
        gatewayBindings: {
          boundMemberNames: new Set(bound ? ['alice'] : []),
          pending: false,
          error: null,
          refresh: async () => {},
        },
      });
      onChange.mockClear();
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="provider-alice"]')!.click());
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0][0][0]).toMatchObject({
        providerId: 'opencode',
        model: bound ? 'gateway-custom-model' : '',
      });
    }
  );
});
