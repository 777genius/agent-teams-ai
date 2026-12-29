export declare const INTEL_MAC_WORKFLOWS: readonly string[];
export declare const INTEL_MAC_COVERAGE_EVENTS: readonly string[];

export declare function findMissingIntelMacCoverage(
  runsByWorkflow: Record<string, unknown>,
  headSha: string
): string[];
