---
title: "AI エージェントチームを共通の目標へ導く"
description: "目標、役割、連絡方法を決め、エージェントにタスクの調整とチーム間の引き継ぎを任せます。無料のローカルデスクトップアプリでチームを指揮できます。"
lang: ja-JP
layout: home
hero:
  name: Agent Teams ドキュメント
  text: "AI エージェントチームを共通の目標へ導く"
  tagline: "目標、役割、連絡のルールを設定。エージェントに作業とチーム間の引き継ぎを任せ、リードには節目、障害、判断が必要な事項を報告するよう指示します。"
  actions:
    - theme: brand
      text: クイックスタート
      link: /ja/guide/quickstart
    - theme: alt
      text: インストール
      link: /ja/guide/installation
    - theme: alt
      text: コンセプト
      link: /ja/reference/concepts
features:
  - icon: '01'
    title: "目標と役割を決める"
    details: "リードに目標、制約、各メンバーの担当範囲を伝えます。"
    link: /ja/guide/create-team
    linkText: "チームを作成する"
  - icon: '02'
    title: "連絡方法を決める"
    details: "メッセージ、タスクへのコメント、明確な引き継ぎで作業を調整します。"
    link: /ja/guide/agent-workflow
    linkText: "連携の仕組みを知る"
  - icon: '03'
    title: "チーム間で連携する"
    details: "別の表示されているチームを名前で指定すると、そのリードがメッセージを受け取り、引き継ぎを調整します。"
    link: /ja/guide/agent-workflow#チーム間コミュニケーション
    linkText: "チーム間コミュニケーション"
  - icon: '04'
    title: "必要な報告を依頼する"
    details: "節目、障害、あなたの判断が必要な事項を報告するようリードに指示します。"
    link: /ja/guide/team-brief-examples
    linkText: "作業指示を書く"
  - icon: '05'
    title: "進捗を把握する"
    details: "担当者、依存関係、状態を確認できます。タスクの完了と承認は別の判断です。"
    link: /ja/guide/agent-workflow
    linkText: "作業を追う"
  - icon: '06'
    title: "ランタイムを選ぶ"
    details: "Claude、Codex、OpenCode、マルチモデルのワークフローを設定します。"
    link: /ja/guide/runtime-setup
    linkText: "ランタイムを設定する"
---

<InstallBlock label="コピー" copied-label="コピーしました" />

## はじめに

プロジェクトを選び、チームを作成して、リードに目標、担当範囲、連絡のルールを伝えましょう。以下のガイドで、最初の起動からチーム間の連携まで進められます。

<DocsCardGrid />

## チームに明確な作業指示を出す

リード、UI 実装担当、テスト担当が orders-api チームと協力する場合の例です。

```text
目標：絞り込み後の注文を CSV に出力する。既存のフィルター機能を維持する。
役割：リードは調整、UI 担当は出力操作の実装、テスト担当は空の結果とダウンロードエラーの検証を行う。
連絡：orders-api という名前のチームに出力先のエンドポイント、CSV 形式、エラー条件を確認する。実装前に仕様を合意し、完了後にテスト結果を引き継ぐ。
報告：節目、作業を妨げる問題、私の判断が必要な事項だけ報告する。最後に成果、実施した検証、残っている制約を伝える。
```

ボードで担当者、依存関係、タスクの状態を確認できます。作業を承認する前に成果が目標を満たすか確認し、詳細が必要なときはコードの変更を確認してください。

## 起動後の次のステップ

最初のチームを作成したら、さらに先へ進むために次のガイドを参照してください。

- **チームブリーフの例** - 実際のブリーフからプロンプトのパターンを学びます: [例を見る](/ja/guide/team-brief-examples)
- **エージェントのワークフロー** - エージェントがタスクボードを通じてどのように調整するかを理解します: [ワークフローを理解する](/ja/guide/agent-workflow)
- **ランタイムの設定** - Claude、Codex、OpenCode、またはマルチモデルのプロバイダーを設定します: [ランタイムを設定する](/ja/guide/runtime-setup)
- **コードレビュー** - 必要に応じて差分を確認し、変更を残すか取り消し、フィードバックを伝えます: [変更をレビューする](/ja/guide/code-review)
- **トラブルシューティング** - 行き詰まった起動、不在のチームメイト、タスクの失敗を診断します: [トラブルシューティング](/ja/guide/troubleshooting)
- **Git と worktree の戦略** - 複数のチームメイトが同じリポジトリを並行して編集する場合に worktree による分離を利用します: [worktree について学ぶ](/ja/guide/git-worktree-strategy)
- **リリースノート** - 各バージョンの新機能を確認します: [リリースを見る](/ja/reference/release-notes)

## リファレンス

正確な用語、プロバイダーの動作、コントリビューター向けアーキテクチャ、プライバシーの境界が必要なときは、リファレンスページを参照してください。

<DocsCardGrid type="reference" />

## 製品プレビュー

<ZoomImage src="/screenshots/product-preview.png" alt="Agent Teams のカンバンボード" caption="タスクの担当、進捗、チームの連携をひとつのワークスペースで確認できます。" />
