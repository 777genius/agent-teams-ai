import type { RepositoryBoardSessionActivity, RepositoryBoardSnapshot } from '@pr-monitor/core';

interface SessionNavigationPort {
  current(): boolean;
  authorize(): Promise<boolean>;
  list(projectId: string): Promise<readonly { id: string }[]>;
  open(projectId: string, sessionId: string): void;
}
type NavigationBoard = Pick<
  RepositoryBoardSnapshot,
  'localWorktrees' | 'localWorktree' | 'localSessions'
>;

function registeredSession(
  board: NavigationBoard,
  key: string
): RepositoryBoardSessionActivity | undefined {
  const worktrees = board.localWorktrees ?? (board.localWorktree ? [board.localWorktree] : []);
  return board.localSessions?.find(
    (session) =>
      session.tool !== 'opencode' &&
      /^[a-f0-9]{64}$/.test(session.id) &&
      worktrees.some((worktree) => worktree.worktreeId === session.worktreeId) &&
      JSON.stringify([session.worktreeId, session.id]) === key
  );
}

/** Resolve an observed opaque ID through the existing registered-session API. */
export function createSessionNavigation(board: NavigationBoard, port: SessionNavigationPort) {
  let pending = false;
  return {
    canOpen: (key: string): boolean =>
      port.current() && registeredSession(board, key) !== undefined,
    async open(key: string): Promise<boolean> {
      if (pending || !port.current()) return false;
      const observed = registeredSession(board, key);
      if (!observed) return false;
      pending = true;
      try {
        if (!(await port.authorize()) || !port.current()) return false;
        const candidates = (await port.list(observed.worktreeId)).slice(0, 4);
        for (const candidate of candidates) {
          if (!port.current()) return false;
          const bytes = new TextEncoder().encode(
            JSON.stringify([observed.worktreeId, candidate.id])
          );
          const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
          const keyHash = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, '0')
          ).join('');
          if (keyHash !== observed.id) continue;
          if (!(await port.authorize()) || !port.current()) return false;
          port.open(observed.worktreeId, candidate.id);
          return true;
        }
        return false;
      } finally {
        pending = false;
      }
    },
  };
}
