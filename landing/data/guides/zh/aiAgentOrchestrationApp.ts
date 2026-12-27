import type { GuideContent } from '../../guidePages';

export const aiAgentOrchestrationApp: GuideContent = {
  title: 'AI 智能体编排工具：在桌面上协同管理多个智能体 | Agent Teams',
  description:
    '用免费开源的 Agent Teams 桌面应用编排 AI 智能体。设定目标、分配角色、跟踪任务交接并验收成果，支持 macOS、Windows 和 Linux。',
  heading: '在桌面应用中编排 AI 智能体',
  intro: [
    '除了写代码，智能体协作还有不少协调工作。谁来拆解目标、分派任务、传递成果？谁来发现进度停滞、判断工作是否完成？这些都属于智能体编排。',
    'Agent Teams 把这些工作集中到电脑上的一个原生窗口中。你向组长说明期望的结果，组长再把任务分给成员。你可以查看成果、了解阻碍进度的问题，并亲自做出事先指定的决策。',
  ],
  screenshot: 'screenshots/2.png',
  screenshotAlt: '组织结构图中展示的团队、智能体和进行中的任务',
  sections: [
    {
      heading: '从提出目标到完成交付',
      list: {
        ordered: true,
        items: [
          '告诉组长期望的结果、工作范围和验收方式。',
          '组长创建任务，按角色分配给团队成员。',
          '成员并行工作，互发消息并更新各自的任务。',
          '审查员检查成果，把需要修改的部分退回。',
          '组长汇报已完成的工作，遇到超出原定范围的事项时向你请示。',
        ],
      },
      link: { label: '从安装到第一次委派任务', doc: 'guide/quickstart' },
    },
    {
      heading: '安排角色、组建团队和交接任务',
      paragraphs: [
        '可以先安排一名组长、一名开发者和一名审查员。这个组合足以让你熟悉任务委派和审查流程。每个团队最多容纳 30 个智能体，但成员越多，日志和模型服务用量也越多，发生冲突的可能性越大。',
        '较大的项目可以分给多个团队。如果工作依赖其他团队的进度，智能体可以跨团队发消息询问，再把答复带回自己的团队。你还可以把团队编入部门或小组，在实时组织图上查看状态和任务进度。',
      ],
      link: { label: '创建团队', doc: 'guide/create-team' },
    },
    {
      heading: '决定智能体可以自主完成哪些操作',
      paragraphs: [
        '日常修改可以交给智能体自行处理。涉及敏感代码、Git 操作或版本发布时，你可以收紧权限。',
      ],
      list: {
        items: [
          '对于支持审批的工具操作，可以逐项确认，也可以自动批准。默认开启自动批准，请在首次启动前检查设置。',
          '任务完成、智能体等待答复或出现错误时接收通知。',
          '在“待处理”（Attention）页面集中查看所有团队中需要你处理的任务和未读消息。',
          '按月设置 Token 用量或预估费用预算，并开启提醒。',
        ],
      },
      link: { label: '通知渠道', doc: 'guide/notification-channels' },
    },
    {
      heading: '让重复工作按计划运行',
      paragraphs: [
        '可以为单个智能体或整个团队安排定时任务，也可以指定时区和重复周期。每个计划都会显示下次运行时间并保留运行历史。团队模板可以复用角色和指令，无需复制之前的任务或对话。',
      ],
    },
    {
      heading: '为什么选择桌面应用',
      paragraphs: [
        '项目、运行环境和登录信息都在你的电脑上。应用会检测已安装的 Claude Code、Codex 和 OpenCode，读取本地项目，并将团队数据保存在本机磁盘上。终端、代码编辑器和差异审查都在同一个窗口中。',
        '在本地运行应用仍可能需要联网。智能体使用托管模型时，会把必要的上下文发送给模型服务商。如果希望模型也在自己的设备上运行，可以连接 Ollama 或 LM Studio 等本地服务，前提是模型确实能调用工具。',
      ],
      link: { label: '哪些数据保留在本地，哪些会发往外部', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: '只能用来编程吗？',
      answer:
        '还可以用来处理其他项目工作。内置模板也涵盖销售、客户支持、运营和学习等场景。',
    },
    {
      question: '使用费用是多少？',
      answer:
        '应用免费开源。你可以先试用无需注册或 API 密钥的免费模型。使用付费模型时，由你接入的服务商计费。',
    },
    {
      question: '智能体卡住了怎么办？',
      answer:
        '打开智能体的状态面板查看诊断信息，给它发消息，或重新启动它。发现进度似乎停滞时，应用还可以发送简短提醒，并限制提醒频率。',
    },
  ],
  docs: [
    { label: '安装', doc: 'guide/installation' },
    { label: '智能体工作流程', doc: 'guide/agent-workflow' },
    { label: '团队任务说明示例', doc: 'guide/team-brief-examples' },
    { label: '集成 MCP', doc: 'guide/mcp-integration' },
  ],
};
