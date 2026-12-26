import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { TEAM_FEED_SCOPE } from '../../../src/features/team-direct-chats/renderer';
import { crossTeamActivityPresentation } from '../../../src/renderer/components/team/activity/crossTeamActivityPresentation';
import { useComposerDraftAddressRequest } from '../../../src/renderer/components/team/messages/useComposerDraftAddressRequest';
import { useMessageReplyRouting } from '../../../src/renderer/components/team/messages/useMessageReplyRouting';

import type { CrossTeamTarget, InboxMessage } from '../../../src/shared/types';

it('keeps captured navigation and reply state in the originating view while preserving local reply behavior', async () => {
  const message:InboxMessage={from:'alpha.lead',to:'lead',text:'TEST cross',read:false,timestamp:'TEST-time',source:'cross_team',conversationId:'TEST-conversation',
    crossTeamNavigation:{fromTeamName:'alpha',toTeamName:'beta',fromTeamKey:'host-team:original.with.dot',toTeamKey:'host-team:beta'}};
  const onTeamClick=vi.fn(),onReply=vi.fn(),openTeamFeed=vi.fn(),focusComposer=vi.fn(),fetchTargets=vi.fn().mockResolvedValue(true);
  const presentation=crossTeamActivityPresentation({message,teamName:'host-team:beta',isCrossTeam:true,isCrossTeamSent:false,
    prefixFrom:'alpha.lead',sentTarget:null,onTeamClick,onReply});
  expect(presentation.origin).toEqual({teamName:'alpha',memberName:'lead'});
  presentation.originTeamClick?.('ignored-latest-name');
  expect(onTeamClick).toHaveBeenCalledWith('host-team:original.with.dot');
  expect(crossTeamActivityPresentation({...{message,teamName:'host-team:beta',isCrossTeam:true,isCrossTeamSent:false,sentTarget:null},
    message:{...message,crossTeamNavigation:undefined},onTeamClick,onReply}).replyClick).toBeUndefined();
  let routing:ReturnType<typeof useMessageReplyRouting>|undefined;
  function Harness({contextId}:{contextId:string}) {
    routing=useMessageReplyRouting({contextId,teamName:'host-team:beta',scope:TEAM_FEED_SCOPE,members:[{name:'lead'}],
      onReply,openTeamFeed,focusComposer,fetchTargets});return null;
  }
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  const container=document.createElement('div');document.body.append(container);const root=createRoot(container);
  try {
    await act(async()=>{root.render(createElement(Harness,{contextId:'TEST-A'}));});
    if(!routing)throw new Error('TEST hook missing');
    await act(async()=>{routing?.handleReplyToTimelineMessage(message);});
    expect(routing.crossTeamReply).toEqual({toTeam:'host-team:original.with.dot',toMember:'lead',conversationId:'TEST-conversation'});
    expect(openTeamFeed).toHaveBeenCalledTimes(1);expect(fetchTargets).toHaveBeenCalledTimes(1);expect(focusComposer).toHaveBeenCalledTimes(1);
    expect(onReply).not.toHaveBeenCalled();
    await act(async()=>{root.render(createElement(Harness,{contextId:'TEST-B'}));});
    expect(routing.crossTeamReply).toBeNull();expect(routing.replyAddressRequest).toBeNull();
    await act(async()=>{routing?.handleReplyToTimelineMessage({...message,source:'inbox',from:'lead',crossTeamNavigation:undefined});});
    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({from:'lead'}),'lead');
  } finally {await act(async()=>root.unmount());container.remove();}
});

it('consumes the applied Reply destination across target refresh and composer remount without losing reply metadata', async () => {
  const message: InboxMessage = { from: 'alpha.lead', to: 'lead', text: 'TEST reply', read: false,
    timestamp: 'TEST-time', source: 'cross_team', conversationId: 'TEST-conversation',
    crossTeamNavigation: { fromTeamName: 'alpha', toTeamName: 'beta',
      fromTeamKey: 'host-team:alpha', toTeamKey: 'host-team:beta' } };
  const available: CrossTeamTarget[] = [{ teamName: 'host-team:alpha', displayName: 'alpha', members: [{ name: 'lead' }] }];
  let routing: ReturnType<typeof useMessageReplyRouting> | undefined;
  const selectTeam = vi.fn(), selectMember = vi.fn();
  const openTeamFeed = vi.fn(), focusComposer = vi.fn(), fetchTargets = vi.fn().mockResolvedValue(true);
  function Composer({ targets }: { targets: CrossTeamTarget[] }) {
    useComposerDraftAddressRequest({ request: routing?.replyAddressRequest, targets, selectTeam, selectMember });
    return null;
  }
  function Harness({ targets, mounted = true }: { targets: CrossTeamTarget[]; mounted?: boolean }) {
    routing = useMessageReplyRouting({ contextId: 'TEST-context', teamName: 'host-team:beta',
      scope: TEAM_FEED_SCOPE, members: [{ name: 'lead' }], openTeamFeed, focusComposer, fetchTargets });
    return mounted ? createElement(Composer, { targets }) : null;
  }
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
  const render = (targets: CrossTeamTarget[], mounted = true) => act(async () => {
    root.render(createElement(Harness, { targets, mounted }));
  });
  try {
    await render([]);
    await act(async () => { routing?.handleReplyToTimelineMessage(message); });
    const originalRequest = routing?.replyAddressRequest;
    expect(originalRequest).not.toBeNull();
    expect(selectTeam).not.toHaveBeenCalled();
    await render(available);
    expect(selectTeam).toHaveBeenCalledExactlyOnceWith('host-team:alpha');
    expect(selectMember).toHaveBeenCalledExactlyOnceWith('lead');
    expect(routing?.replyAddressRequest).toBeNull();
    expect(routing?.crossTeamReply?.conversationId).toBe('TEST-conversation');
    selectTeam('host-team:manual-choice'); selectMember('TEST-manual-member');
    await render([...available]);
    await render([...available], false);
    await render([...available]);
    expect(selectTeam).toHaveBeenCalledTimes(2);
    expect(selectTeam).toHaveBeenLastCalledWith('host-team:manual-choice');
    expect(selectMember).toHaveBeenLastCalledWith('TEST-manual-member');
    await render([], false);
    await act(async () => { routing?.handleReplyToTimelineMessage(message); });
    const nextRequest = routing?.replyAddressRequest;
    expect(nextRequest).not.toBe(originalRequest);
    await act(async () => { originalRequest?.onApplied?.(); });
    expect(routing?.replyAddressRequest).toBe(nextRequest);
    await render(available);
    expect(selectTeam).toHaveBeenCalledTimes(3);
    expect(routing?.replyAddressRequest).toBeNull();
  } finally { await act(async () => root.unmount()); container.remove(); }
});
