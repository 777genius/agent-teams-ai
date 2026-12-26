import type { GuideContent } from '../guidePages';

export const aiAgentOrchestrationApp: GuideContent = {
  title: 'AI Agent Orchestration Desktop App | Agent Teams',
  description:
    'Orchestrate AI agents from a free, open-source desktop app. Set a goal, assign roles, follow handoffs and approve results on macOS, Windows and Linux.',
  heading: 'AI agent orchestration in a desktop app',
  intro: [
    'Orchestration is the part of agent work that is not writing code: splitting a goal, choosing who does what, passing results along, noticing when something is stuck and deciding when the job is done.',
    'Agent Teams handles that layer in a native window on your computer. You describe the outcome to a lead. The lead delegates to teammates, and you get results, blockers and the decisions you asked to keep.',
  ],
  screenshot: 'screenshots/2.png',
  sections: [
    {
      heading: 'How a goal becomes finished work',
      list: {
        ordered: true,
        items: [
          'You brief the lead with an outcome, the limits and the checks you expect.',
          'The lead creates tasks and assigns them to teammates by role.',
          'Teammates work in parallel, message each other and update their tasks.',
          'A reviewer checks the result and sends back anything that needs a fix.',
          'The lead reports what was done and asks you about anything outside the brief.',
        ],
      },
      link: { label: 'From install to a first delegated task', doc: 'guide/quickstart' },
    },
    {
      heading: 'Roles, teams and handoffs',
      paragraphs: [
        'Start with a lead, a builder and a reviewer. That is enough to see how delegation and review work before you add more agents. A team can have up to 30 agents, but more agents also mean more logs, more provider usage and a higher chance of conflicts.',
        'Larger projects can use several teams. Agents can message another team about a dependency and bring the answer back to their own. You can group teams into departments or squads and see them on a live map with status and task progress.',
      ],
      link: { label: 'Create a team', doc: 'guide/create-team' },
    },
    {
      heading: 'Choose how much freedom agents get',
      paragraphs: [
        'You do not have to choose between watching every step and hoping for the best. Let agents run on their own for routine changes, and tighten control for sensitive code, Git operations or releases.',
      ],
      list: {
        items: [
          'Approve supported tool actions one by one, or auto-approve them. Auto-approve is on by default, so check it before the first launch.',
          'Get a notification when a task completes, an agent needs an answer or an error occurs.',
          'Find tasks and unread messages that need you, across all teams, on one Attention page.',
          'Set monthly token or estimated-cost budgets with alerts.',
        ],
      },
      link: { label: 'Notification channels', doc: 'guide/notification-channels' },
    },
    {
      heading: 'Work that repeats',
      paragraphs: [
        'You can schedule a single agent or a whole team, including recurring runs with a time zone. Each schedule shows upcoming runs and keeps a run history. Team templates let you reuse roles and instructions without copying old tasks or conversations.',
      ],
    },
    {
      heading: 'Why a desktop app',
      paragraphs: [
        'Your projects, runtimes and logins are already on your computer. The app works with them there: it detects installed Claude Code, Codex and OpenCode runtimes, reads the local project and keeps team data on disk. A terminal, a code editor and diff review are in the same window.',
        'Local does not mean offline. If an agent uses a hosted model, the context it needs goes to that provider. If you prefer to keep model calls on your own hardware, you can connect a local server such as Ollama or LM Studio, as long as the model can really call tools.',
      ],
      link: { label: 'What stays local and what does not', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'Is it only for coding?',
      answer:
        'No. It is built for coding and broader project work. Built-in templates also cover areas such as sales, support, operations and learning.',
    },
    {
      question: 'What does it cost?',
      answer:
        'The app is free and open source. You can start with a free model that needs no signup or API key. Paid models are billed by the provider you connect.',
    },
    {
      question: 'What happens when an agent gets stuck?',
      answer:
        'Open its status for diagnostics, send it a message or restart it. The app can also send a short, rate-limited nudge when progress appears to have stalled.',
    },
  ],
  docs: [
    { label: 'Installation', doc: 'guide/installation' },
    { label: 'Agent workflow', doc: 'guide/agent-workflow' },
    { label: 'Team brief examples', doc: 'guide/team-brief-examples' },
    { label: 'MCP integration', doc: 'guide/mcp-integration' },
  ],
};
