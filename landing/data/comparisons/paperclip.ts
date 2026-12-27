import type { GuideContent } from '../guidePages';

export const paperclip: GuideContent = {
  title: 'Agent Teams vs Paperclip for AI Agent Orchestration',
  description: 'Compare Paperclip and Agent Teams across goal tracking, scheduled agent work, budget controls, live collaboration and task-level code review.',
  heading: 'Agent Teams vs Paperclip',
  intro: [
    'Paperclip gives an organization a control plane for goals, agents, assigned issues, and spending. Agent Teams gives a lead and teammates a shared workspace where they can divide work, message each other, and review changes while a project is underway.',
    'Both support work delegated to agents. The strongest distinction is where you spend your time as the operator. Paperclip emphasizes how ongoing work is governed across the organization. Agent Teams emphasizes following the handoffs and reviewing the results during a team run.',
  ],
  screenshot: 'screenshots/1.png',
  sections: [
    {
      heading: 'How the two workflows are organized',
      table: {
        head: ['Decision', 'Paperclip', 'Agent Teams'],
        rows: [
          ['What organizes work?', 'Company goals, projects, org-chart roles, and assigned issues.', 'Team goals, named leads and teammates, and linked tasks on a shared board.'],
          ['When does an agent run?', 'Heartbeats can wake an agent on a schedule, after assignment, or after a follow-up.', 'A live team lead delegates work and teammates update tasks and hand off messages during a run.'],
          ['How do you control spend?', 'Set company, agent, or project budgets. Reported spend can trigger threshold alerts and pauses.', 'Inspect token use and cost when the runtime reports it. Use the budget settings available for your workflow.'],
          ['How do you review work?', 'Use issue threads, work products, and configured approval stages as the record of work.', 'Review changes from the task and accept, reject, or comment on the relevant diff hunks.'],
        ],
      },
      sources: [
        { label: 'Paperclip organization, tasks and heartbeats', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Paperclip costs and budget controls', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Paperclip approvals', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Agent Teams code review', doc: 'guide/code-review' },
    },
    {
      heading: 'Choose by the work you need to oversee',
      paragraphs: [
        'For a weekly maintenance queue, Paperclip offers a way to assign ongoing roles, wake agents when work arrives, check reported spend, and require approval before sensitive changes move forward.',
        'For an afternoon debugging session, try Agent Teams in a small test repository. Have one teammate reproduce the bug, one implement the fix, and one verify it independently. Watch the handoff on the board and review the diff when it is ready.',
        'To compare them fairly, use the same starting code and the same model where available. Record which decisions required you to intervene, where the evidence was captured, and whether you can audit the outcome later.',
      ],
      example: 'Keep requests that arrive twice from producing duplicate records. Start with a failing test, assign one implementer, and have a reviewer verify both retry behavior and the original happy path. Leave deployment to a human.',
      link: { label: 'Run and monitor work in Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: 'What is a heartbeat in Paperclip?',
      answer: 'It is an agent run triggered by a schedule, a task assignment, or another supported event. Paperclip uses heartbeats to hand an agent the work and context it should act on.',
    },
    {
      question: 'Do both tools support different agent runtimes?',
      answer: 'Yes. Paperclip uses adapters. Agent Teams lets you choose a configured runtime and model per teammate. Check the integration and authentication options you need in each tool.',
    },
  ],
  docs: [
    { label: 'Create a team', doc: 'guide/create-team' },
    { label: 'Compare providers and runtimes', doc: 'reference/providers-runtimes' },
    { label: 'Review and approve work', doc: 'guide/review-and-approve' },
  ],
};
