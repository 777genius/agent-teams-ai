import type { GuideContent } from '../../guidePages';

export const claudeCodeAgentTeamsGui: GuideContent = {
  title: 'Claude Code 多智能体团队的桌面图形界面（GUI）| Agent Teams',
  description:
    '通过免费桌面应用管理 Claude Code 智能体团队，在同一个窗口查看任务、消息、日志和代码差异。支持 macOS、Windows 和 Linux。',
  heading: '用桌面图形界面管理 Claude Code 智能体团队',
  intro: [
    '在终端里跟进一个 Claude Code 会话很容易。几个智能体同时处理同一个项目时，你还需要弄清谁负责哪项任务、谁在等待答复，以及代码具体改了什么。',
    'Agent Teams 是一款免费开源的独立桌面应用，和 Claude Code 分开维护。Claude Code 仍在你的电脑上运行并与模型服务商通信。Agent Teams 在同一个窗口中提供团队协作功能，包括组长、分工明确的成员、任务看板、消息、日志和代码审查。',
  ],
  screenshot: 'screenshots/8.png',
  screenshotAlt: '任务详情面板中的附件和执行日志',
  sections: [
    {
      heading: '可以查看哪些信息，执行哪些操作',
      list: {
        items: [
          '在看板上跟踪任务进度，智能体会在工作时更新看板。',
          '打开任务，查看说明、负责人、评论、附件和执行日志。',
          '直接给组长或任意成员发消息，也可以选择几名成员发起群聊。',
          '查看单项任务的代码差异，逐块接受或拒绝修改，也可以留下评论。',
          '成员启动失败时，查看启动状态和诊断信息。如果支持单独重试，就无需重启整个团队。',
          '查看智能体启动的后台服务，打开服务地址或停止服务。',
        ],
      },
      link: { label: '智能体在应用中的工作流程', doc: 'guide/agent-workflow' },
    },
    {
      heading: '如何组建 Claude Code 团队',
      list: {
        ordered: true,
        items: [
          '安装应用，打开要交给智能体处理的项目文件夹。建议使用 Git 项目，因为代码差异审查依赖 Git。',
          '让应用检测 Claude Code。如果还没登录，可以在应用内连接，也可以在终端中运行 claude auth login。',
          '创建一个包含组长、开发者和审查员的团队。为每名成员选择 Claude 模型，或沿用 Claude Code 设置中的默认模型。',
          '决定哪些操作允许智能体自行执行。工具请求默认自动批准。如果所选运行环境支持手动审批，且你希望逐项确认，请在启动设置中关闭自动批准。',
          '启动团队，告诉组长要完成什么工作。',
        ],
      },
      link: { label: '配置 Claude Code 运行环境', doc: 'guide/runtime-setup' },
    },
    {
      heading: '给组长一份便于拆分的任务说明',
      paragraphs: [
        '组长会把目标拆成任务，所以任务说明的质量比智能体的数量更重要。说明期望的结果、允许修改的代码范围、必须保留的部分，以及如何验收。',
      ],
      example:
        '给报表页面添加 CSV 导出功能。只修改报表模块，不要改动身份验证逻辑。请审查员用大文件测试。如需扩大范围，先征求我的同意。测试完成后把结果发给我。',
      link: { label: '更多团队任务说明示例', doc: 'guide/team-brief-examples' },
    },
    {
      heading: '什么时候适合团队协作，什么时候单独做就够了',
      paragraphs: [
        '如果工作能拆成多个可独立推进的部分，或需要一个智能体检查另一个智能体的成果，就适合使用团队。团队消耗的 Token 比单个智能体多，而且两名成员同时编辑同一个文件时可能互相干扰。',
        '小修小补可以使用单人模式。团队里只有一名成员，但看板、日志和审查功能都保留。如果工作量增加，之后也可以添加成员。',
      ],
    },
    {
      heading: '代码会发送到哪里',
      paragraphs: [
        '团队、任务和消息都保存在本地。Agent Teams 没有用于存储你代码的云端后端。Claude Code 仍会按照模型服务商的条款，把提示词和所需的文件内容发送给该服务商。',
      ],
      link: { label: '隐私与本地数据', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: '这就是 Claude Code 内置的智能体团队功能吗？',
      answer:
        '不是。Agent Teams 是独立的开源桌面应用，支持将 Claude Code 作为运行环境之一，并提供自己的看板、消息和审查流程。',
    },
    {
      question: '可以沿用已有的 Claude 账号吗？',
      answer:
        '可以。你可以通过 Claude Code 登录，也可以使用 API 密钥。应用本身免费，Claude 的用量限制和费用仍按你与服务商的约定执行。',
    },
    {
      question: '所有成员都必须使用 Claude 吗？',
      answer:
        '不用。整个团队可以统一使用 Claude Code，也可以让部分成员通过 Codex 或 OpenCode 使用其他模型。',
    },
  ],
  docs: [
    { label: '快速入门', doc: 'guide/quickstart' },
    { label: '创建团队', doc: 'guide/create-team' },
    { label: '代码审查', doc: 'guide/code-review' },
    { label: '故障排查', doc: 'guide/troubleshooting' },
  ],
};
