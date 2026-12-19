export declare const INTEL_MAC_RUNNER: 'macos-15-intel';
export declare const INTEL_MAC_LABEL: 'ci:intel';
export declare const INTEL_MAC_NIGHTLY_CRON: string;

export interface IntelMacLaneDecision {
  required: boolean;
  reason: string;
}

export interface IntelMacMatrixEntry {
  platform: string;
  runner: string;
  [key: string]: unknown;
}

export declare function decideIntelMacLanes(
  eventName: string,
  event: unknown
): IntelMacLaneDecision;

export declare function selectIntelMacMatrix(
  include: unknown,
  required: boolean
): IntelMacMatrixEntry[];
