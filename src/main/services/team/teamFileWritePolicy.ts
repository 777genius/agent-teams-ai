import type { LegacySourceWriteAdmissionPolicy } from '@agent-teams/legacy-agent-host/lifecycle';

/**
 * The teams directory is shared by every copy of this app on the machine, by e2e
 * runs and by native Claude Code sessions. Transcript lookups may read any team,
 * but they write under a team directory (its transcript index, a repaired
 * projectPath in config.json) only when this policy says the team may be written.
 * Every place that builds such a lookup decides it explicitly: the main process
 * asks whether the team is managed by this app profile, worker threads and
 * standalone defaults never write.
 */
export type TeamFilePublication = (write: () => Promise<void>) => Promise<void>;
export type TeamFileWritePolicy = ((teamName: string) => Promise<boolean>) & {
  capturePublication?(teamName: string): TeamFilePublication;
};

/** Anything but an explicit yes, including a policy that throws or rejects, means read only. */
export async function mayWriteTeamFiles(
  policy: TeamFileWritePolicy,
  teamName: string
): Promise<boolean> {
  try {
    return (await policy(teamName)) === true;
  } catch {
    return false;
  }
}

/** Capture before the first asynchronous read; a denied write never prevents observation. */
export function captureTeamFilePublication(
  policy: TeamFileWritePolicy,
  teamName: string
): TeamFilePublication {
  try {
    return (
      policy.capturePublication?.(teamName) ??
      (async (write) => {
        if (await mayWriteTeamFiles(policy, teamName)) await write();
      })
    );
  } catch {
    return async () => undefined;
  }
}

/** Forward the captured policy rather than granting an old observation a new owner. */
export function delegateTeamFileWritePolicy(read: () => TeamFileWritePolicy): TeamFileWritePolicy {
  return Object.assign((teamName: string) => read()(teamName), {
    capturePublication(teamName: string): TeamFilePublication {
      const policy = read();
      const publish = captureTeamFilePublication(policy, teamName);
      return async (write) => {
        if (read() === policy) {
          await publish(async () => {
            if (read() === policy) await write();
          });
        }
      };
    },
  });
}

/** Profile authority and the existing source publication fence are both required. */
export function restrictTeamFileWritePolicy(
  profile: TeamFileWritePolicy,
  readSource: () => LegacySourceWriteAdmissionPolicy | undefined,
  sourceRequired: () => boolean = () => false
): TeamFileWritePolicy {
  return Object.assign((teamName: string) => profile(teamName), {
    capturePublication(teamName: string): TeamFilePublication {
      try {
        const source = readSource();
        if (!source && sourceRequired()) return async () => undefined;
        const admission = source?.capture(teamName);
        if (admission?.kind === 'read-only') return async () => undefined;
        return async (write) => {
          const guarded = async () => {
            if (
              (await mayWriteTeamFiles(profile, teamName)) &&
              readSource() === source &&
              (source !== undefined || !sourceRequired())
            ) {
              admission?.assertCurrent();
              await write();
            }
          };
          if (admission) await admission.run(() => admission.publish(guarded));
          else await guarded();
        };
      } catch {
        return async () => undefined;
      }
    },
  });
}
