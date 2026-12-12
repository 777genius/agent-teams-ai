import { useEffect, useState } from 'react';

import { api } from '@renderer/api';

/**
 * True while the app routes teams through the selected Host. In that mode the status-based model
 * validation cannot know model availability (Host-fed statuses never carry it): the Host's own check
 * of the exact draft is the authority and the launch guard stays blocked until that proof exists.
 */
export function useHostBackendSelected(open: boolean): boolean {
  const [selected, setSelected] = useState(false);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void (async () => {
      try {
        const snapshot = await api.agentBackend?.getConnections();
        if (current) setSelected(snapshot?.state === 'ready');
      } catch {
        if (current) setSelected(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [open]);
  return selected;
}
