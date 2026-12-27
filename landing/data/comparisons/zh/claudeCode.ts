import type { GuideContent } from '../../guidePages';

export const claudeCode: GuideContent = {
  title: 'Claude Code 原生智能体团队与 Agent Teams 桌面应用对比',
  description:
    '对比 Claude Code 内置的智能体团队功能和 Agent Teams 图形界面，了解终端会话、模型选择、任务共享和代码差异审查的具体操作。',
  heading: 'Claude Code 原生智能体团队和 Agent Teams 桌面应用怎么选？',
  intro: [
    'Anthropic 在 Claude Code 中提供了实验性的团队功能。Agent Teams 是一款独立的桌面应用，可以让 Claude Code、Codex 和 OpenCode 协同工作。两者都支持组长和成员共享任务列表、互发消息。',
    '如果你已经在终端中使用 Claude Code，只需要两名成员帮忙排查一个缺陷，可以先试试内置功能。如果想把修复任务交给 Codex，再打开任务卡片检查代码变更，桌面应用更适合这一流程。',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: '为团队成员分别选择 AI 服务商和模型的配置面板',
  sections: [
    {
      heading: '改用图形界面后，操作上有什么区别？',
      table: {
        head: ['工作步骤', 'Claude Code 原生智能体团队', 'Agent Teams 桌面应用'],
        rows: [
          ['启动团队', '开启实验性功能，在交互式会话中请 Claude 组建团队。', '打开项目，创建团队，选择组长并配置成员，然后启动。'],
          ['选择模型', '描述团队时，可以为某个成员指定 Claude 模型。', '为每名成员选择运行环境和模型。例如，组长可以用 Claude Code，审查员可以用 Codex。'],
          ['跟进讨论', '在终端的智能体面板中选择成员，或在支持分屏的终端中使用独立窗格。', '查看任务评论、给成员发私信或发起群聊。'],
          ['验收成果', '请审查员对照各自的发现，再由组长汇总。可以用钩子在任务完成时强制执行检查。', '查看执行日志并审查任务的代码差异。可以发表评论，或逐块决定保留哪些修改。'],
        ],
      },
      sources: [
        { label: 'Anthropic 的 Claude Code 智能体团队文档', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Agent Teams 支持的运行环境和模型', doc: 'reference/providers-runtimes' },
    },
    {
      heading: '用 Claude Code 原生团队进行只读排查',
      paragraphs: [
        '根据 Anthropic 的文档，设置 CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 即可启用团队功能。使用这项设置启动 Claude Code 交互式会话，说明各成员的角色。进程内显示模式只需一个终端，无需先配置分屏。',
        '如果一个缺陷有两种可能的成因，可以让两名调查者互相质疑对方的解释。要求双方指出相关文件，并分别说明哪一项观察结果可以推翻自己的假设。',
      ],
      example:
        '请组建一个团队，排查为什么刷新页面后已保存的筛选条件会消失。一名成员追踪应用如何写入设置，另一名成员追踪页面如何恢复设置。只读排查，不要修改文件。互相交流发现，并给出一个能区分这两种成因的测试。',
      sources: [
        { label: '如何启用原生团队功能', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: '终端显示模式', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: '用桌面应用实现修复并审查代码',
      list: {
        ordered: true,
        items: [
          '打开一个用完即可删除的 Git 测试项目。连接要使用的运行环境，确认每名成员都能访问所选模型。',
          '选择使用 Claude Code 的组长、一名开发者和一名审查员。如果希望另一个模型评估修改，可以为审查员选择不同的运行环境。',
          '请组长把未通过的筛选功能测试和预期结果写到任务卡片上。指定开发者为唯一有权修改相关文件的成员。',
          '修复后请审查员运行测试。打开卡片，对照实际代码差异核实报告的结果，再决定是否批准。',
        ],
      },
      link: { label: '在桌面应用中审查任务', doc: 'guide/review-and-approve' },
    },
    {
      heading: '什么时候一个会话就够了？',
      paragraphs: [
        '如果只是改一个错别字，或明显只需改一行代码，给多个智能体交代任务可能比自己检查修复还费时。每名活跃成员也会消耗模型额度。可以先用一个 Claude Code 会话，或在应用中开启单人模式，等有具体问题需要核实时再加入审查员。',
      ],
    },
  ],
  faq: [
    {
      question: 'Agent Teams 是 Anthropic 官方推出的 Claude Code 图形界面吗？',
      answer:
        '不是。它是一款独立的开源应用，有自己的团队配置、任务看板和审查界面。Claude Code 是可以接入的运行环境之一。',
    },
    {
      question: '使用 Claude Code 原生智能体团队必须安装 tmux 吗？',
      answer:
        '不用。你可以在主终端内选择成员。如果想分窗格显示，Anthropic 文档介绍了 tmux 和 iTerm2 两种方案。',
    },
    {
      question: '桌面应用可以继续使用现有的 Claude Code 登录信息吗？',
      answer:
        '可以。应用支持使用已有的 Claude Code 登录信息或 API 密钥。服务商的用量限制和费用仍然适用。选择其他运行环境的成员需要通过对应环境获得访问权限。',
    },
  ],
  docs: [
    { label: '配置 Claude Code', doc: 'guide/runtime-setup' },
    { label: '创建第一个团队', doc: 'guide/create-team' },
    { label: '审查代码变更', doc: 'guide/code-review' },
  ],
};
