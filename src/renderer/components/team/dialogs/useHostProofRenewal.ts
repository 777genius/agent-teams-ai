import { useEffect, useState } from 'react';

/** Renewals per unchanged draft: bounds model calls when a dialog is left open. */
export const HOST_PROOF_MAX_RENEWALS = 3;

/**
 * A Host proof is fresh only for the Host's own bounded window. When it lapses while the dialog is
 * still open on the same draft, the form must re-verify instead of staying blocked until the user
 * edits something. The returned counter feeds the preparation request signature, so every renewal
 * re-runs the exact same Host preflight (the Host decides whether a new proof is granted).
 * `resetKey` identifies the draft; a changed draft starts again from zero.
 */
export function useHostProofRenewal(input: {
  active: boolean;
  /** Earliest expiry of the currently valid proofs, Infinity when none is valid. */
  expiresAt: number;
  resetKey: string;
}): number {
  const [state, setState] = useState({ resetKey: input.resetKey, count: 0 });
  const count = state.resetKey === input.resetKey ? state.count : 0;
  const { active, expiresAt, resetKey } = input;
  useEffect(() => {
    if (!active || !Number.isFinite(expiresAt) || count >= HOST_PROOF_MAX_RENEWALS) return;
    const timer = setTimeout(
      () => setState({ resetKey, count: count + 1 }),
      Math.min(2_147_483_647, Math.max(0, expiresAt - Date.now() + 1))
    );
    return () => clearTimeout(timer);
  }, [active, expiresAt, resetKey, count]);
  return count;
}
