export interface MemberAdditionProgress {
  name: string;
  fingerprint: string;
  acknowledged: boolean;
}

/** Keep partial additions available until every binding acknowledgement completes. */
export async function submitMemberAdditionBatch<T extends { name: string }>(input: {
  teamName: string;
  entries: readonly T[];
  progressByTeam: Map<string, Map<string, MemberAdditionProgress>>;
  addMember: (entry: T) => Promise<void>;
  acknowledgeMember?: (name: string) => void | Promise<void>;
  onAddingChange: (adding: boolean) => void;
  onCompleted: () => void;
}): Promise<void> {
  input.onAddingChange(true);
  try {
    let progress = input.progressByTeam.get(input.teamName);
    if (!progress) {
      progress = new Map();
      input.progressByTeam.set(input.teamName, progress);
    }
    await executeMemberAdditionBatch(
      input.entries,
      progress,
      input.addMember,
      input.acknowledgeMember
    );
    input.progressByTeam.delete(input.teamName);
    input.onCompleted();
  } finally {
    input.onAddingChange(false);
  }
}

/**
 * Keep the durable member addition separate from its gateway-binding acknowledgement.
 * A failed acknowledgement is retried without attempting to add the same member twice.
 */
export async function executeMemberAdditionBatch<T extends { name: string }>(
  entries: readonly T[],
  progress: Map<string, MemberAdditionProgress>,
  addMember: (entry: T) => Promise<void>,
  acknowledgeMember?: (name: string) => void | Promise<void>
): Promise<void> {
  const acknowledge = async (key: string, item: MemberAdditionProgress): Promise<void> => {
    if (item.acknowledged) return;
    await Promise.resolve(acknowledgeMember?.(item.name));
    progress.set(key, { ...item, acknowledged: true });
  };

  // Retry acknowledgements left pending by an earlier partial batch before new writes.
  for (const [key, item] of progress) await acknowledge(key, item);

  for (const entry of entries) {
    const name = entry.name.trim();
    const key = name.toLowerCase();
    const fingerprint = JSON.stringify(entry);
    const existing = progress.get(key);
    if (existing && existing.fingerprint !== fingerprint) {
      throw new Error(
        `Member "${name}" was already added with different settings. Reopen the team editor before retrying.`
      );
    }
    if (!existing) {
      await addMember(entry);
      progress.set(key, { name, fingerprint, acknowledged: false });
    }
    const current = progress.get(key)!;
    await acknowledge(key, current);
  }
}
