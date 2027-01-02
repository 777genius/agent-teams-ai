export interface PromotionLayout {
  stableAliases: Record<string, string>;
  legacyStableAliases: Record<string, string>;
  legacyUpdaterAliases: Record<string, string>;
  feedSources: {
    windowsX64: string;
    windowsArm64: string;
    linux: string;
    linuxDeb: string;
    linuxRpm: string;
    linuxPacman: string;
    macArm64Zip: string;
    macArm64Dmg: string;
    macX64Zip: string;
    macX64Dmg: string;
  };
  sourceAssets: string[];
}

export interface PromotionConfig {
  repository: string;
  tag: string;
  version: string;
  isPrerelease: boolean;
  dryRun: boolean;
  publishRelease: boolean;
  publishPrereleaseAsLatest: boolean;
  allowPublishedRecovery: boolean;
  outputDirectory: string | null;
}

export interface UpdaterFeedInput {
  directory: string;
  version: string;
  releaseDate: string;
  feedSources: PromotionLayout['feedSources'];
  macMinimumSystemVersion: string;
  releaseNotes?: string;
}

export function getPromotionLayout(version: string): PromotionLayout;
export function parsePromotionConfig(
  environment?: Record<string, string | undefined>
): PromotionConfig;
export function buildUpdaterFeeds(input: UpdaterFeedInput): Promise<Record<string, string>>;
export function getMacUpdaterMinimumSystemVersion(macMinimumSystemVersion: unknown): string;
export function validateRelease(
  release: {
    tagName: string;
    isDraft: boolean;
    isPrerelease: boolean;
    name?: string | null;
    body?: string | null;
  },
  config: Pick<PromotionConfig, 'tag' | 'allowPublishedRecovery'>
): void;
export function promoteExistingDraft(options?: {
  environment?: Record<string, string | undefined>;
  now?: () => Date;
}): Promise<
  | {
      repository: string;
      tag: string;
      targetCommit: string;
      sourceAssets: number;
      aliases: number;
      feeds: string[];
      dryRun: boolean;
      published: boolean;
      outputDirectory?: string;
    }
  | { mode: 'carry-mac'; operation: 'prepare' | 'stage-draft'; published: false }
>;
