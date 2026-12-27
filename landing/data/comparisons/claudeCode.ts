import type { GuideContent } from '../guidePages';

export const claudeCode: GuideContent = {
  title: 'Claude Code agent teams vs Agent Teams desktop app',
  description:
    'Compare native Claude Code agent teams with the Agent Teams GUI. See how terminal sessions, model choice, shared tasks and diff review work in each.',
  heading: 'Claude Code agent teams vs the Agent Teams desktop app',
  intro: [
    'Anthropic ships an experimental team feature inside Claude Code. Agent Teams is an independent desktop app that can run Claude Code, Codex and OpenCode together. Both give a lead and teammates a shared task list and a way to exchange messages.',
    'If you already work in a Claude Code terminal and need two teammates to investigate a bug, start there. If you want to assign the fix to Codex and inspect the changes on a task card, the desktop app fits that workflow.',
  ],
  screenshot: 'screenshots/15.png',
  sections: [
    {
      heading: 'What changes when you choose the GUI?',
      table: {
        head: ['Workflow', 'Native Claude Code agent teams', 'Agent Teams desktop app'],
        rows: [
          ['Start a team', 'Enable the experimental feature and ask Claude to assemble a team in an interactive session.', 'Open a project, create a team, choose the lead and configure teammates before launch.'],
          ['Choose models', 'Specify a Claude model for a teammate when describing the team.', 'Select a runtime and model per member. A Claude Code lead can work with a Codex reviewer.'],
          ['Follow a discussion', 'Select a teammate in the terminal agent panel or use split panes in a supported terminal.', 'Read task comments, message a member directly or start a group chat.'],
          ['Check the result', 'Ask reviewers to compare findings and have the lead summarize them. Hooks can enforce checks at task completion.', 'Read the execution log and review the task diff. Leave comments or decide which hunks to keep.'],
        ],
      },
      sources: [
        { label: 'Anthropic documentation for Claude Code agent teams', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Agent Teams runtime and model choices', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Try native Claude Code for a read-only investigation',
      paragraphs: [
        'Anthropic documents CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 as the switch for enabling teams. Start an interactive Claude Code session with that setting and describe the roles. The in-process display works in a single terminal, so you can try the workflow before configuring panes.',
        'For a bug with two plausible causes, let each investigator challenge the other’s explanation. Ask for a file reference and one observation that would disprove each theory.',
      ],
      example:
        'Create a team to investigate why a saved filter disappears after reload. One teammate should trace how the app writes settings. Another should trace how the page restores them. Keep the investigation read-only, exchange findings and give me one test that distinguishes the two causes.',
      sources: [
        { label: 'How to enable native teams', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: 'Terminal display modes', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: 'Try the desktop app for implementation and review',
      list: {
        ordered: true,
        items: [
          'Open a disposable Git project. Connect the runtimes you plan to use and check each member’s model access.',
          'Choose a Claude Code lead, one builder and a reviewer. Use a different runtime for the reviewer if you want a second model to assess the change.',
          'Ask the lead to put the failing filter test and its expected result on a card. Give the builder sole ownership of the files.',
          'Ask the reviewer to run the test after the fix. Open the card and compare the reported result with the actual diff before approval.',
        ],
      },
      link: { label: 'Review a task in the desktop app', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'When one session is enough',
      paragraphs: [
        'For a typo or a change confined to one obvious line, briefing multiple agents can take longer than checking the fix yourself. Every active teammate also uses model capacity. Start with one Claude Code session or a solo team in the app, then add a reviewer when there is a specific question to answer.',
      ],
    },
  ],
  faq: [
    {
      question: 'Is Agent Teams an official Claude Code GUI from Anthropic?',
      answer:
        'No. It is an independent open-source app with its own team setup, task board and review interface. Claude Code is one of the runtimes you can connect.',
    },
    {
      question: 'Do native Claude Code agent teams require tmux?',
      answer:
        'No. You can select teammates inside the main terminal. For separate panes, Anthropic documents tmux and iTerm2 options.',
    },
    {
      question: 'Can I keep using my Claude Code login in the desktop app?',
      answer:
        'Yes. The app can use Claude Code with an existing login or an API key. Provider usage limits and charges still apply. A teammate using another runtime needs access through that runtime.',
    },
  ],
  docs: [
    { label: 'Set up Claude Code', doc: 'guide/runtime-setup' },
    { label: 'Create your first team', doc: 'guide/create-team' },
    { label: 'Review code changes', doc: 'guide/code-review' },
  ],
};
