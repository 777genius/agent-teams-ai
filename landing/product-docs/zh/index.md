---
title: "带领 AI 智能体团队实现共同目标"
description: "设定目标、角色和沟通规则，让智能体协调任务，并在团队之间交接成果。通过免费的本地桌面应用带领团队。"
lang: zh-Hans
layout: home
hero:
  name: Agent Teams 文档
  text: "带领 AI 智能体团队实现共同目标"
  tagline: "设定目标、角色和沟通规则。让智能体协调工作，让团队交接成果，并要求负责人只汇报里程碑、阻碍和需要你决策的事项。"
  actions:
    - theme: brand
      text: 快速开始
      link: /zh/guide/quickstart
    - theme: alt
      text: 安装
      link: /zh/guide/installation
    - theme: alt
      text: 概念
      link: /zh/reference/concepts
features:
  - icon: '01'
    title: "明确目标和角色"
    details: "向负责人说明目标、限制条件以及每位成员的职责。"
    link: /zh/guide/create-team
    linkText: "创建团队"
  - icon: '02'
    title: "约定沟通方式"
    details: "智能体通过消息、任务评论和明确的成果交接协调工作。"
    link: /zh/guide/agent-workflow
    linkText: "了解协作方式"
  - icon: '03'
    title: "开展跨团队协作"
    details: "按名称向另一个可见团队发送消息，由该团队的负责人接收并协调交接。"
    link: /zh/guide/agent-workflow#跨团队通信
    linkText: "跨团队通信"
  - icon: '04'
    title: "要求重点汇报"
    details: "指示负责人汇报里程碑、阻碍和需要你参与的决策。"
    link: /zh/guide/team-brief-examples
    linkText: "编写任务说明"
  - icon: '05'
    title: "查看工作进展"
    details: "查看负责人、依赖关系和任务状态。完成任务与批准结果是不同的步骤。"
    link: /zh/guide/agent-workflow
    linkText: "跟进工作"
  - icon: '06'
    title: "选择运行时"
    details: "配置 Claude、Codex、OpenCode 或多模型工作流。"
    link: /zh/guide/runtime-setup
    linkText: "配置运行时"
---

<InstallBlock label="复制" copied-label="已复制" />

## 从这里开始

选择项目，创建团队，并向负责人说明目标、职责分工和沟通规则。以下指南将帮助你启动第一个团队，并开展跨团队协作。

<DocsCardGrid />

## 给团队一份明确的任务说明

以下示例适用于由负责人、界面开发智能体和测试智能体组成、与 orders-api 团队协作的团队：

```text
目标：将筛选后的订单导出为 CSV，保留现有筛选功能。
角色：负责人协调工作。界面开发智能体添加导出操作。测试智能体检查空结果和下载错误。
沟通：向名为 orders-api 的团队确认导出接口、CSV 格式和错误情况。实现前先就接口约定达成一致，完成后交接测试结果。
汇报：只向我汇报里程碑、阻碍或需要我做出的决策。结束时说明成果、已执行的检查和剩余限制。
```

通过看板查看任务负责人、依赖关系和状态。批准工作前，确认结果是否达到目标。需要了解细节时，可以检查代码变更。

## 启动后的下一步

创建第一个团队后，浏览这些指南以进一步深入：

- **团队简报示例** - 从真实世界的简报中学习提示词模式：[查看示例](/zh/guide/team-brief-examples)
- **智能体工作流** - 了解智能体如何通过任务看板协调工作：[了解工作流](/zh/guide/agent-workflow)
- **运行时设置** - 配置 Claude、Codex、OpenCode 或多模型提供方：[配置运行时](/zh/guide/runtime-setup)
- **代码审查** - 按需查看代码差异、保留或撤销变更并提供反馈：[审查变更](/zh/guide/code-review)
- **故障排查** - 诊断卡住的启动、缺失的队友以及任务失败：[故障排查](/zh/guide/troubleshooting)
- **Git 与 worktree 策略** - 当多名队友并行编辑同一仓库时，使用 worktree 隔离：[了解 worktree](/zh/guide/git-worktree-strategy)
- **发布说明** - 查看每个版本的新内容：[查看发布版本](/zh/reference/release-notes)

## 参考

当你需要准确的术语、提供方行为、贡献者架构或隐私边界时，请使用参考页面。

<DocsCardGrid type="reference" />

## 产品预览

<ZoomImage src="/screenshots/product-preview.png" alt="Agent Teams 看板" caption="任务分工、工作进展与团队协作都能在同一个工作区中查看。" />
