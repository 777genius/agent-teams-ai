/** Closed stopped-source diagnostic vocabulary; values never carry a team, path or credential. */
export const LEGACY_STOPPED_SOURCE_DIAGNOSTIC_BOUNDARIES = [
  'config-read',
  'team-meta-read',
  'members-meta-read',
  'private-configuration',
  'record-shape',
  'lead-roster',
  'removed-members',
  'draft-roster',
  'saved-settings',
  'native-identity',
  'product-records',
  'owner-facts',
  'notification-facts',
  'delivery-outbox',
  'command-facts',
  'launch-state',
  'live-process',
  'source-roots',
  'snapshot-header',
] as const;
export type LegacyStoppedSourceDiagnosticBoundary =
  (typeof LEGACY_STOPPED_SOURCE_DIAGNOSTIC_BOUNDARIES)[number];
