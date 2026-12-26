import type { GuideContent } from '../guidePages';

export const multiAgentKanban: GuideContent = {
  title: 'Multi-Agent Kanban Board for Coding Agents | Agent Teams',
  description:
    'A kanban board where coding agents create and update tasks while you watch, comment and review. Free desktop app for macOS, Windows and Linux.',
  heading: 'A multi-agent kanban board for coding agents',
  intro: [
    'When several coding agents work at once, chat history is a poor way to track them. A board answers the questions you actually have: what is in progress, who owns it, what is blocked and what is ready for you to look at.',
    'In Agent Teams the board is where the work happens. The lead turns your goal into tasks, teammates update those tasks as they go, and you can step in on any card.',
  ],
  screenshot: 'screenshots/1.png',
  sections: [
    {
      heading: 'What each column tells you',
      table: {
        head: ['Column', 'Meaning', 'What to do'],
        rows: [
          [
            'Todo',
            'The task exists but nobody is working on it.',
            'Check that it is specific enough.',
          ],
          [
            'In Progress',
            'A teammate is working on it.',
            'Watch for updates and avoid duplicate work.',
          ],
          ['Review', 'The work needs to be inspected.', 'Open the task and read the changes.'],
          [
            'Done',
            'The owner says it is finished.',
            'Confirm the review state before relying on it.',
          ],
          ['Approved', 'Review passed.', 'Treat it as finished.'],
        ],
      },
      paragraphs: [
        'Done and Approved are separate on purpose. An agent saying it has finished is not the same as someone checking the result.',
      ],
      link: { label: 'Run and monitor work', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'What is inside a card',
      paragraphs: [
        'A task carries everything needed to understand it later: a description, an owner, comments, attachments, dependencies and a history of status changes. Task logs show the tool calls and messages for that one assignment, so you do not have to search a full session to learn why a file changed.',
        'When code changes are detected for a task, you can open their diff there. You can accept the good hunks, reject the rest and ask for a fix.',
      ],
      link: { label: 'Task-scoped code review', doc: 'guide/code-review' },
    },
    {
      heading: 'Ways to steer from the board',
      list: {
        items: [
          'Use quick actions on a card to start it, complete it or request review.',
          'Reassign a task when one teammate is idle and another has too much to do.',
          'Link tasks so that one waits until another is complete.',
          'Leave a comment on the task instead of a direct message, so the note stays with the work.',
          'Create a task yourself, or describe it to the lead and attach a screenshot.',
          'Sort related tasks into folders with drag and drop.',
        ],
      },
    },
    {
      heading: 'Keep the board useful',
      paragraphs: [
        'A board is only as good as its tasks. Good ones are small enough to finish, specific enough to review and come with a way to check the result. If the lead writes vague cards, tell it to split them:',
      ],
      example:
        'Split this into separate tasks for the API change, the form and the tests. Keep each one independently reviewable, and post the test command and result before you mark it complete.',
    },
    {
      heading: 'When agents work in parallel',
      paragraphs: [
        'Independent tasks can run at the same time. Trouble starts when two agents edit the same files. Give each task a clear area, use a dependency when order matters, or let OpenCode teammates work in their own Git worktrees. If the Review column grows faster than you can read it, pause the team. More agents will not help at that point.',
      ],
      link: { label: 'Git and worktree strategy', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Do I have to move the cards myself?',
      answer:
        'No. Agents update task status through the board tools as they work. You can also change status, owner and review state from the board.',
    },
    {
      question: 'Can I use the board with a single agent?',
      answer:
        'Yes. Solo mode is a one-member team. The agent creates its own tasks and shows progress on the same board.',
    },
    {
      question: 'Where is the board data stored?',
      answer:
        'On your computer. Task files and team data are kept in local folders, not on an Agent Teams server.',
    },
  ],
  docs: [
    { label: 'Agent workflow', doc: 'guide/agent-workflow' },
    { label: 'Review and approve', doc: 'guide/review-and-approve' },
    { label: 'Concepts and vocabulary', doc: 'reference/concepts' },
    { label: 'Quickstart', doc: 'guide/quickstart' },
  ],
};
