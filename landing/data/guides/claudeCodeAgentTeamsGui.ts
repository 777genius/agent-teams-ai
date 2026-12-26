import type { GuideContent } from '../guidePages';

export const claudeCodeAgentTeamsGui: GuideContent = {
  title: 'Desktop GUI for Teams of Claude Code Agents',
  description:
    'Run a team of Claude Code agents from a free desktop app. See tasks, messages, logs and diffs in one window on macOS, Windows and Linux.',
  heading: 'A desktop GUI for teams of Claude Code agents',
  intro: [
    'One Claude Code session in a terminal is easy to follow. Several agents working on the same project are not: you need to know who owns which task, who is waiting for an answer and what changed in the code.',
    'Agent Teams is a free, open-source desktop app that puts that in a window. It is a separate project, not part of Claude Code: Claude Code still runs on your machine and talks to the model provider, and the app adds the team around it: a lead, teammates with roles, a task board, messages, logs and code review.',
  ],
  screenshot: 'screenshots/8.png',
  sections: [
    {
      heading: 'What you can see and do',
      list: {
        items: [
          'Follow tasks on a kanban board that agents update while they work.',
          'Open a task to read its description, owner, comments, attachments and execution logs.',
          'Message the lead or any teammate directly, or start a group chat with a few of them.',
          'Review the diff for one task, then accept or reject individual hunks or leave a comment.',
          'Check startup status and diagnostics when a teammate does not come up, and retry a supported teammate without restarting the whole team.',
          'See which background services agents have started, open their URLs and stop them.',
        ],
      },
      link: { label: 'How agent work moves through the app', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Set up a Claude Code team',
      list: {
        ordered: true,
        items: [
          'Install the app and open the project folder you want agents to work in. A Git project is best, because diff review relies on Git.',
          'Let the app detect Claude Code. If you are not signed in yet, connect from the app or run "claude auth login" in a terminal.',
          'Create a team with a lead, a builder and a reviewer. Pick a Claude model for each member, or keep the default from your Claude Code settings.',
          'Decide how much agents may do alone. Auto-approve for tools is on by default, so open the launch settings and turn it off if you want to approve tool requests yourself, where the selected runtime supports that.',
          'Launch the team and tell the lead what you want done.',
        ],
      },
      link: { label: 'Claude Code runtime setup', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Give the lead a brief it can split up',
      paragraphs: [
        'The lead turns your goal into tasks, so the brief matters more than the number of agents. Name the outcome, the part of the code that is in scope, what to leave alone and how to check the result.',
      ],
      example:
        'Add CSV export to the reports page. Keep changes inside the reports feature and do not touch authentication. Have the reviewer test it with a large file. Ask me before changing the scope, and send me the test result when it is ready.',
      link: { label: 'More team brief examples', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'When a team is worth it, and when it is not',
      paragraphs: [
        "A team helps when work splits into parts that can move separately, or when you want one agent to check another. It also uses more tokens than a single agent, and two teammates editing the same file can get in each other's way.",
        'For a small fix, use solo mode. It is a one-member team with the same board, logs and review, and you can add teammates later if the job grows.',
      ],
    },
    {
      heading: 'Where your code goes',
      paragraphs: [
        "Teams, tasks and messages are stored locally, and there is no Agent Teams cloud backend that keeps your code. Claude Code still sends prompts and the file contents it needs to the model provider, under that provider's terms.",
      ],
      link: { label: 'Privacy and local data', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'Is this the agent teams feature inside Claude Code?',
      answer:
        'No. Agent Teams is a separate open-source desktop app. It uses Claude Code as one of its runtimes and has its own board, messages and review flow.',
    },
    {
      question: 'Can I use my existing Claude access?',
      answer:
        'Yes. The Claude path works with a Claude Code login or an API key. The app itself is free. Usage limits and costs on the Claude side stay between you and the provider.',
    },
    {
      question: 'Do all teammates have to run on Claude?',
      answer:
        'No. You can keep the whole team on Claude Code or give some teammates a Codex or OpenCode model instead.',
    },
  ],
  docs: [
    { label: 'Quickstart', doc: 'guide/quickstart' },
    { label: 'Create a team', doc: 'guide/create-team' },
    { label: 'Code review', doc: 'guide/code-review' },
    { label: 'Troubleshooting', doc: 'guide/troubleshooting' },
  ],
};
