import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  AddMemberDialog,
  type AddMemberEntry,
} from '@renderer/components/team/dialogs/AddMemberDialog';
import {
  executeMemberAdditionBatch,
  type MemberAdditionProgress,
} from '@renderer/components/team/dialogs/memberAdditionFlow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const funding = vi.hoisted(() => ({ markSaved: vi.fn() }));
vi.mock('@features/gateway-provider/renderer', () => ({
  useGatewayMemberBindings: () => ({
    pending: false,
    run: async (operation: () => Promise<void>) => operation(),
    markSaved: funding.markSaved,
  }),
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/hooks/useOpenCodePassiveStatusPrefetch', () => ({
  useOpenCodePassiveStatusPrefetch: () => undefined,
}));
vi.mock('@renderer/components/team/members/memberNameSets', () => ({
  getNextSuggestedMemberName: () => 'alice',
}));
vi.mock('@renderer/components/team/members/MembersEditorSection', () => ({
  createMemberDraft: (value: { name: string }) => ({ ...value, id: 'test-member' }),
  buildMembersFromDrafts: (members: AddMemberEntry[]) => members,
  validateMemberNameInline: () => null,
  MembersEditorSection: ({ fieldError }: { fieldError?: string }) => <div>{fieldError}</div>,
}));
vi.mock('@renderer/components/ui/button', () => ({
  Button: ({
    children,
    disabled,
    onClick,
  }: {
    children: React.ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));
vi.mock('@renderer/components/ui/dialog', () => {
  const Content = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Content,
    DialogContent: Content,
    DialogDescription: Content,
    DialogFooter: Content,
    DialogHeader: Content,
    DialogTitle: Content,
  };
});

describe('member addition acknowledgement retry', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    funding.markSaved.mockReset().mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('retries acknowledgement after the accepted addition enters the refreshed roster', async () => {
    funding.markSaved.mockRejectedValueOnce(new Error('Funding read failed'));
    const progress = new Map<string, MemberAdditionProgress>();
    const existingNames: string[] = [];
    const added = vi.fn(async (entry: AddMemberEntry) => {
      existingNames.push(entry.name);
      render();
    });
    const onAdd = vi.fn(
      async (entries: AddMemberEntry[], acknowledge?: (name: string) => void | Promise<void>) =>
        executeMemberAdditionBatch(entries, progress, added, acknowledge)
    );
    const render = () =>
      root.render(
        <AddMemberDialog
          open
          teamName="test-only"
          existingNames={[...existingNames]}
          onClose={vi.fn()}
          onAdd={onAdd}
        />
      );
    await act(async () => render());
    const submit = () =>
      [...host.querySelectorAll('button')].find((button) => button.textContent === 'Add member')!;
    await act(async () => submit().click());
    expect(added).toHaveBeenCalledOnce();
    expect(existingNames).toEqual(['alice']);
    expect(host.textContent).toContain('Funding read failed');
    expect(submit().disabled).toBe(false);

    await act(async () => submit().click());
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(added).toHaveBeenCalledOnce();
    expect(funding.markSaved).toHaveBeenCalledTimes(2);
    expect(progress.get('alice')?.acknowledged).toBe(true);
  });

  it('continues to reject an unrelated pre-existing member with the same name', async () => {
    const onAdd = vi.fn();
    await act(async () =>
      root.render(
        <AddMemberDialog
          open
          teamName="test-only"
          existingNames={['alice']}
          onClose={vi.fn()}
          onAdd={onAdd}
        />
      )
    );
    const submit = [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add member'
    )!;
    expect(submit.disabled).toBe(true);
    await act(async () => submit.click());
    expect(onAdd).not.toHaveBeenCalled();
  });
});
