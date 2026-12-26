import type { GuideContent } from '../guidePages';

export const claudeCodeCodexOpencodeTeam: GuideContent = {
  title: 'Claude Code, Codex and OpenCode in One Team | Agent Teams',
  description:
    'Run Claude Code, Codex and OpenCode agents in one team with a shared task board, messages and review. Choose a runtime and model for each teammate.',
  heading: 'Run Claude Code, Codex and OpenCode in one team',
  intro: [
    'If you use more than one coding agent, you have probably carried context between them by hand: copy a plan from one terminal, paste it into another, then ask a third to check the result.',
    'Agent Teams lets them share a team instead. Each teammate has its own runtime and model, while tasks, comments and review live in one place that all of them use.',
  ],
  screenshot: 'screenshots/15.png',
  sections: [
    {
      heading: 'What each runtime brings',
      table: {
        head: ['Runtime', 'Models', 'Access'],
        rows: [
          ['Claude Code', 'Claude models', 'Claude Code login or API key'],
          ['Codex', 'OpenAI models', 'Codex login or API key'],
          [
            'OpenCode',
            'Many providers, plus local model servers',
            'A free model with no login, or access to a supported provider',
          ],
        ],
      },
      paragraphs: [
        'You do not need all three to begin. Set up the one you already use, confirm that a small team launches, then add another.',
      ],
      link: { label: 'Providers and runtimes', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'A sensible first mix',
      list: {
        items: [
          'Lead on Claude Code or Codex. Keep coordination on the provider you trust most.',
          'Builder on OpenCode. This gives you a wide choice of models for implementation work.',
          'Reviewer on a different model from the builder. A second model can catch mistakes that the first one tends to miss.',
        ],
      },
      paragraphs: [
        'One provider for everyone is simpler to debug, but a shared rate limit can stop the whole team. A mixed team spreads that risk and needs a little more setup. If you want to mix, this is a good place to start:',
      ],
    },
    {
      heading: 'Set it up',
      list: {
        ordered: true,
        items: [
          'Install the app. It detects Claude Code, Codex and OpenCode if they are already on your machine and guides you through setup if they are not.',
          'Check that each provider you plan to use is signed in and that the model you want appears in its list.',
          'Create a team and choose a provider and model for every member.',
          'Give each runtime one small task first. This separates setup problems from problems with the work.',
          'Launch the full team and brief the lead.',
        ],
      },
      link: { label: 'Runtime setup, step by step', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'How they work together',
      paragraphs: [
        'Agents do not need the same runtime to cooperate. A Claude Code lead can assign a task to an OpenCode builder, and a Codex reviewer can comment on the result. They use the same board and can send each other messages.',
        'You see one team rather than three tools. Open a task to find its owner, comments, logs and code changes, then approve it or ask for a fix.',
        'A brief for a mixed team can look like this:',
      ],
      example:
        'Lead: split the settings page rewrite into small tasks. Builder: implement them one at a time and post the test result on each task. Reviewer: check every diff against its task and send back anything outside the scope.',
      link: { label: 'Agent workflow', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Differences you should expect',
      list: {
        items: [
          'The runtimes do not have identical features. Logs and transcripts can be more detailed in one than in another.',
          'Rate limits, model access and billing still belong to each provider.',
          'Model names are passed to the runtime as they are. If one is rejected, check it in that runtime first.',
          'Several agents in one checkout can collide. OpenCode teammates can use separate Git worktrees to avoid this.',
        ],
      },
      link: { label: 'Git and worktree strategy', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Do I need three subscriptions?',
      answer:
        'No. You can start with the free OpenCode model, which needs no signup or API key, or use the provider access you already have.',
    },
    {
      question: "Can I change a teammate's model later?",
      answer:
        'Yes. Provider and model are settings of each team member. After a change, try one small task before you hand over larger work.',
    },
    {
      question: 'Can I use local models as well?',
      answer:
        'Yes. Ollama, LM Studio, llama.cpp and other OpenAI-compatible servers connect through the OpenCode path. The model must support tool calls, and the app tests that before launch.',
    },
  ],
  docs: [
    { label: 'Quickstart', doc: 'guide/quickstart' },
    { label: 'Create a team', doc: 'guide/create-team' },
    { label: 'Code review', doc: 'guide/code-review' },
    { label: 'FAQ', doc: 'reference/faq' },
  ],
};
