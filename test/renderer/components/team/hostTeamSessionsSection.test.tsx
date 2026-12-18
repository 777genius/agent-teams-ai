import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ state: { activeContextId: 'local' }, page: vi.fn() }));
vi.mock('@renderer/store', () => ({ useStore: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state) }));
vi.mock('@renderer/api', () => ({ api: { teams: { getHostTeamSessionPage: mocks.page } } }));
vi.mock('@features/localization/renderer', () => ({ useAppTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/components/chat/viewers/MarkdownViewer', () => ({
  MarkdownViewer: ({ content }: { content: string }) => <div data-retained-text>{content}</div>,
}));

import { HostTeamSessionsSection } from '@renderer/components/team/HostTeamSessionsSection';
import { TooltipProvider } from '@renderer/components/ui/tooltip';

import type { BackendTeamSessionPage, HostTeamSessionSummary, HostTeamSessionStream } from '@features/agent-backend/contracts';

const row = (letter: string): HostTeamSessionSummary => ({
  kind: 'host_session', id: 'host-session-' + letter.repeat(64), startedAt: 1000,
  window: { start: 1000, end: null }, clock: 'qualified', members: 1, generations: 1,
  isOngoing: false, gaps: [],
});
function page(id: string, stream: HostTeamSessionStream, text: string, nextCursor: string | null = null): BackendTeamSessionPage {
  return { kind: 'team-session-page', sessionId: id, stream, revision: 'a'.repeat(64), log: null,
    messages: [{ messageId: stream === 'inputs' ? 'host-input-' + 'b'.repeat(64) : 'response-original',
      memberName: 'lead', observedAt: stream === 'inputs' ? null : '2026-01-01T00:00:00Z',
      ...(stream === 'inputs' ? { phase: 'terminal' as const } : {}), text, part: 0, parts: 1 }],
    gaps: [], nextCursor };
}
let node: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); mocks.state.activeContextId = 'local'; mocks.page.mockReset();
  node = document.createElement('div'); document.body.appendChild(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });
function button(text: string): HTMLButtonElement {
  const value = [...node.querySelectorAll('button')].find(item =>
    item.textContent === text || item.getAttribute('aria-label') === text);
  expect(value).toBeDefined(); return value!;
}
async function click(text: string) { await act(async () => button(text).click()); }
async function openHistory() {
  await act(async () => node.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
}
async function render(teamName: string, session: HostTeamSessionSummary) {
  await act(async () => root.render(<TooltipProvider><HostTeamSessionsSection teamName={teamName} sessions={[session]}
    sessionsLoading={false} sessionsError={null} selectedSessionId={null} onSelectSession={() => undefined} /></TooltipProvider>));
}
it('history remains usable without qualified task clocks and pages through the conversation', async () => {
  const session = { ...row('a'), clock: 'unqualified' as const, window: null, startedAt: null };
  mocks.page.mockImplementation(async (_team: string, id: string, stream: HostTeamSessionStream, cursor?: string) =>
    page(id, stream, cursor ? 'Older retained response' : 'First retained response', cursor ? null : 'signed-next'));
  await render('host-team:original', session);
  expect(button('sessions.filterBySession').disabled).toBe(true);
  await openHistory();
  expect(node.textContent).toContain('First retained response');
  await click('sessions.next');
  expect(node.textContent).toContain('Older retained response');
  expect(node.textContent).not.toContain('First retained response');
  expect(mocks.page).toHaveBeenCalledWith('host-team:original', session.id, 'conversation', 'signed-next');
  expect(mocks.page.mock.calls.every(call => call[2] === 'conversation')).toBe(true);
  await click('sessions.previous');
  expect(node.textContent).toContain('First retained response');
});
it('a partial page still signals missing history without exposing internal gap reasons', async () => {
  const session = row('a');
  mocks.page.mockResolvedValue({ ...page(session.id, 'conversation', 'Visible response'), gaps: ['retention'] });
  await render('host-team:a', session); await openHistory();
  const status = node.querySelector<HTMLElement>('[role="status"][data-host-gaps]');
  expect(status?.textContent).toBe('hostActivity.partial');
  expect(status?.dataset.hostGaps).toBe('retention');
  expect(node.textContent).not.toContain('retention');
  expect(node.textContent).toContain('Visible response');
});
it('an in-flight Next page cannot paint into a different Team or connection', async () => {
  const a = row('a'), b = row('b');
  let finishA!: (value: BackendTeamSessionPage) => void, finishB!: (value: BackendTeamSessionPage) => void;
  mocks.page.mockImplementation((team: string, id: string, stream: HostTeamSessionStream, cursor?: string) => {
    if (cursor) return new Promise<BackendTeamSessionPage>(resolve => {
      if (team === 'host-team:a') finishA = resolve; else finishB = resolve;
    });
    return Promise.resolve(page(id, stream, team + '/' + mocks.state.activeContextId, 'next'));
  });
  await render('host-team:a', a); await openHistory(); await click('sessions.next');
  await render('host-team:b', b); await openHistory();
  await act(async () => finishA(page(a.id, 'conversation', 'STALE Team A page')));
  expect(node.textContent).toContain('host-team:b/local'); expect(node.textContent).not.toContain('STALE');
  await click('sessions.next');
  mocks.state.activeContextId = 'remote';
  await render('host-team:b', b); await openHistory();
  await act(async () => finishB(page(b.id, 'conversation', 'STALE local connection page')));
  expect(node.textContent).toContain('host-team:b/remote'); expect(node.textContent).not.toContain('STALE');
});
it('a changed page revision requires refresh and cannot mix old and new responses', async () => {
  const session = row('a');
  mocks.page.mockResolvedValueOnce(page(session.id, 'conversation', 'Original response', 'next'))
    .mockResolvedValueOnce({ ...page(session.id, 'conversation', 'CHANGED response'), revision: 'b'.repeat(64) })
    .mockResolvedValueOnce({ ...page(session.id, 'conversation', 'Fresh response'), revision: 'b'.repeat(64) });
  await render('host-team:a', session); await openHistory(); await click('sessions.next');
  expect(node.querySelector('[role="alert"]')?.textContent).toBe('hostActivity.changed');
  expect(node.textContent).not.toContain('CHANGED response');
  await click('actions.refresh');
  expect(node.textContent).toContain('Fresh response');
  expect(node.textContent).not.toContain('sessions.previous');
});
