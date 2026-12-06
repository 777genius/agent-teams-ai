import { hostTeamSelectionKey } from './hostTeamRouting';
import {
  qualifyHostTaskReferenceTeam,
  translateHostTaskReferences,
} from './translateHostTaskReferences';

import type { BackendConnectionSnapshot } from '../contracts/connections';
import type { BackendTeamSnapshot } from '../contracts/teamSnapshot';
import type { InboxMessage } from '@shared/types/team';

/** Display names stay canonical. Navigation uses only existing original scope bindings. */
export function remapHostCrossTeamMessages(
  messages: BackendTeamSnapshot['messages'],
  teamName: string,
  selection: string,
  bindings: BackendConnectionSnapshot['bindings']
): InboxMessage[] {
  const selected = bindings.filter(
    (binding) => hostTeamSelectionKey(binding.handle.handleId) === selection
  );
  const owner = selected.length === 1 ? selected[0].ownerResourceRef : undefined;
  return messages.map((message) => {
    const origin = message.crossTeamOrigin;
    const key = (handle: string | undefined, resource: string) => {
      if (!owner) return undefined;
      const matches = bindings.filter(
        (binding) =>
          binding.ownerResourceRef === owner &&
          binding.teamResourceRef === resource &&
          (handle === undefined || binding.handle.handleId === handle)
      );
      return matches.length === 1 ? hostTeamSelectionKey(matches[0].handle.handleId) : undefined;
    };
    const from = origin ? key(origin.fromHandleId, origin.fromTeamResourceRef) : undefined;
    const to = origin ? key(origin.toHandleId, origin.toTeamResourceRef) : undefined;
    const map = (value?: string) => {
      if (origin && value !== undefined) {
        const isFrom = value === origin.fromTeamName;
        const isTo = value === origin.toTeamName;
        if (isFrom || isTo) {
          const original = isFrom ? from : to;
          if (original && (!isFrom || !isTo || from === to)) return original;
          return `${selection}:unbound:${encodeURIComponent(value)}`;
        }
      }
      return qualifyHostTaskReferenceTeam(value, teamName, selection, bindings);
    };
    return {
      ...message,
      text: translateHostTaskReferences(message.text, map),
      ...(message.summary === undefined
        ? {}
        : { summary: translateHostTaskReferences(message.summary, map) }),
      ...(message.taskRefs === undefined
        ? {}
        : { taskRefs: message.taskRefs.map((ref) => ({ ...ref, teamName: map(ref.teamName) })) }),
      ...(origin
        ? {
            crossTeamNavigation: {
              fromTeamName: origin.fromTeamName,
              toTeamName: origin.toTeamName,
              ...(from === undefined ? {} : { fromTeamKey: from }),
              ...(to === undefined ? {} : { toTeamKey: to }),
            },
          }
        : {}),
    };
  });
}
