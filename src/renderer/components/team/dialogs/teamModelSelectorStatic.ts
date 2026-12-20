import type { TeamProviderId } from '@shared/types';

export const PROVIDERS: { id: TeamProviderId; label: string; comingSoon: boolean }[] = [
  { id: 'anthropic', label: 'Anthropic', comingSoon: false },
  { id: 'codex', label: 'Codex', comingSoon: false },
  { id: 'opencode', label: 'OpenCode', comingSoon: false },
];

export const CURATED_OPENCODE_PROVIDER_TABS = [
  { sourceId: 'cursor-acp', label: 'Cursor' },
  { sourceId: 'github-copilot', label: 'GitHub Copilot' },
  { sourceId: 'xai', label: 'SuperGrok' },
  { sourceId: 'kiro', label: 'Kiro' },
  { sourceId: 'kimi-for-coding', label: 'Kimi' },
  { sourceId: 'zai-coding-plan', label: 'Z.AI' },
  { sourceId: 'minimax-coding-plan', label: 'MiniMax' },
] as const;
