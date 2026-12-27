import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { ChatOpenCodeDeliveryErrors } from './ChatOpenCodeDeliveryErrors';

import type { ConversationScope } from '@features/team-direct-chats/renderer';
import type { ResolvedTeamMember } from '@shared/types';

vi.mock('@features/runtime-provider-management/renderer', async () => {
  return await import('../../../../features/runtime-provider-management/renderer/ui/RuntimeProviderErrorAlert');
});

it.each([
  [{ kind: 'direct', participant: 'jack' }, undefined],
  [{ kind: 'group', groupChatId: 'group-1' }, 'group-1'],
] satisfies [ConversationScope, string | undefined][])(
  'copies scoped OpenCode delivery diagnostics in %j',
  async (scope, groupChatId) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const member: ResolvedTeamMember = {
      name: 'jack',
      status: 'idle',
      currentTaskId: null,
      taskCount: 0,
      lastActiveAt: null,
      messageCount: 0,
      runtimeAdvisory: {
        kind: 'api_error',
        observedAt: '2026-04-25T10:00:00.000Z',
        message: 'OpenCode Go is unavailable',
        openCodeDelivery: {
          groupChatId,
          model: 'opencode-go/model',
          runtimeVersion: '2.4.1',
          deliveryState: 'tool_error',
          toolNames: ['agent-teams_message_send'],
          originalError: 'HTTP 503, api_key=synthetic-secret',
        },
      },
    };

    try {
      await act(async () =>
        root.render(
          <ChatOpenCodeDeliveryErrors
            members={[member]}
            scope={{ kind: 'group', groupChatId: 'another-group' }}
          />
        )
      );
      expect(host.textContent).toBe('');
      await act(async () =>
        root.render(<ChatOpenCodeDeliveryErrors members={[member]} scope={scope} />)
      );
      expect(host.textContent).toContain('jack: OpenCode Go is unavailable');
      await act(async () => host.querySelector('button')!.click());
      expect(writeText).toHaveBeenCalledTimes(1);
      const [report] = writeText.mock.calls[0];
      expect(report).toContain('OpenCode version: 2.4.1');
      expect(report).toContain('Resolved delivery model: opencode-go/model');
      expect(report).toContain('Original error: HTTP 503');
      expect(report).toContain('Delivery state: tool_error');
      expect(report).toContain('Tools observed: agent-teams_message_send');
      expect(report).not.toContain('synthetic-secret');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
      else Reflect.deleteProperty(navigator, 'clipboard');
      vi.unstubAllGlobals();
    }
  }
);
