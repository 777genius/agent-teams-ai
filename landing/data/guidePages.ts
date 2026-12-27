/**
 * Localized search landing pages. This file holds only what the site chrome needs
 * (footer, sitemap, llms.txt, prerender); page copy lives in data/guides/.
 */
export const guideLocales = ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] as const;
export type GuideLocale = (typeof guideLocales)[number];
export const isGuideLocale = (code: string): code is GuideLocale =>
  guideLocales.some(locale => locale === code);

export const guidePages = [
  {
    path: '/claude-code-agent-teams-gui',
    label: 'Claude Code teams GUI',
    summary: 'Lead a team of Claude Code agents from a desktop window.',
  },
  {
    path: '/multi-agent-kanban',
    label: 'Multi-agent kanban',
    summary: 'A task board that coding agents update as they work.',
  },
  {
    path: '/ai-agent-orchestration-app',
    label: 'Agent orchestration app',
    summary: 'Delegate, coordinate and check work across several agents.',
  },
  {
    path: '/claude-code-codex-opencode-team',
    label: 'Claude Code + Codex + OpenCode',
    summary: 'Give each teammate its own runtime and model.',
  },
] as const;

export const comparisonPages = [
  {
    path: '/agent-teams-vs-vibe-kanban',
    label: 'Agent Teams vs Vibe Kanban',
    summary: 'Compare agent coordination, workspaces and code review.',
  },
  {
    path: '/agent-teams-vs-claude-code-agent-teams',
    label: 'Agent Teams vs Claude Code agent teams',
    summary: 'Compare the desktop app with native Claude Code teams.',
  },
] as const;

export type GuidePagePath = (typeof guidePages)[number]['path'];

export type GuideSection = {
  sources?: { label: string; href: string }[];
  heading: string;
  paragraphs?: string[];
  /** Sample text the reader can adapt, shown as a quote. */
  example?: string;
  list?: { ordered?: boolean; items: string[] };
  table?: { head: string[]; rows: string[][] };
  /** `doc` is a path inside the documentation site. */
  link?: { label: string; doc: string };
};

export type GuideContent = {
  title: string;
  description: string;
  heading: string;
  intro: string[];
  /** `path` of an entry in data/screenshots.ts. */
  screenshot: string;
  screenshotAlt?: string;
  sections: GuideSection[];
  faq: { question: string; answer: string }[];
  docs: { label: string; doc: string }[];
};
