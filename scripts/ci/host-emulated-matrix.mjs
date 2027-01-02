import { pathToFileURL } from 'node:url';

export const HOST_EMULATED_LINUX_LANES = [
  'team',
  'taskboard',
  'skills',
  'cross-team',
  'collaboration',
  'extensions',
  'import',
  'import-lifecycle',
  'management',
  'codex-login',
  'codex',
  'claude',
  'claude-lifecycle',
  'opencode',
  'review',
  'selection',
  'processes',
  'opencode-v2-management',
];

export const HOST_EMULATED_DARWIN_INCLUDE = [
  {
    lane: 'installer',
    runner: 'macos-15',
    platform: 'darwin-arm64',
  },
  {
    lane: 'opencode-v2-review-quit',
    runner: 'macos-15',
    platform: 'darwin-arm64',
    'candidate-build': '24H241',
    v2Journeys: [
      {
        lane: 'opencode-v2-review',
        mode: 'native-review-ui',
        readback: 'native-review-readback-ui',
      },
      {
        lane: 'opencode-v2-quit-active',
        mode: 'native-quit-ui',
        readback: 'native-quit-readback-ui',
      },
      {
        lane: 'opencode-v2-quit-pending-open',
        mode: 'native-quit-ui',
        readback: 'native-quit-readback-ui',
      },
    ],
  },
  {
    lane: 'opencode-v2-resume-chat',
    runner: 'macos-15',
    platform: 'darwin-arm64',
    'candidate-build': '24H241',
    v2Journeys: [
      { lane: 'opencode-v2-resume', mode: 'native-resume-ui', readback: '' },
      {
        lane: 'opencode-v2-chat-attachments',
        mode: 'native-conversation-ui',
        readback: 'native-readback-ui',
      },
    ],
  },
];

export function hostEmulatedMatrix({ eventName, labels = [] }) {
  const full =
    eventName !== 'pull_request' || labels.includes('full-e2e');
  return {
    lane: [...HOST_EMULATED_LINUX_LANES],
    include: full ? HOST_EMULATED_DARWIN_INCLUDE : [],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raw = process.env.PR_LABELS;
  const labels = raw && raw !== 'null' ? JSON.parse(raw) : [];
  const matrix = hostEmulatedMatrix({ eventName: process.env.WORKFLOW_EVENT ?? '', labels });
  process.stdout.write(`matrix=${JSON.stringify(matrix)}\n`);
}
