import type { GuideContent } from '../../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams と OpenRig を比較｜自律型AIチームの開発ツール',
  description:
    'Agent Teams と OpenRig の違いを比較。YAMLによる役割定義や継続的なミッションから、タスクボード、プロバイダーの選択、コードレビューまで、チーム開発の手順を紹介します。',
  heading: '自律型コーディングエージェントのチーム開発に使う Agent Teams と OpenRig の違い',
  intro: [
    'Agent Teams でも OpenRig でも、リーダーに期待する成果を伝え、専門のメンバーに作業を任せて成果物を確認できます。選ぶときのポイントは、チームの定義方法、セッションをまたいで作業を再開する手順、結果の確認方法です。',
    'OpenRig はチームをYAMLで定義し、継続的な目標をミッションとして扱います。現在のリリースではターミナルのダッシュボードに加え、ローカルで動くブラウザー用の作業画面 Studio も利用できます。Agent Teams ではチームごとにタスクボードを共有し、他のチームと連携しながら、同じ作業画面でタスク単位のコードレビューを行えます。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'タスクと進捗状況を表示した Agent Teams のかんばんボード',
  sections: [
    {
      heading: 'セットアップ、作業の割り振り、レビューを比較',
      table: {
        head: ['作業', 'OpenRig', 'Agent Teams'],
        rows: [
          ['チームの定義', 'YAML形式の rig に役割を記述します。初期構成には実装担当とレビュー担当が含まれます。', 'アプリでチームを作成し、リーダー、メンバー、それぞれの実行環境とモデルを選びます。'],
          ['役割ごとのモデル選択', '初期構成では Claude Code と Codex を使います。セットアップ時に使う予定のプロバイダーだけを確認できます。', 'Claude Code、Codex、OpenCode などの対応する連携先から、メンバーごとに実行環境とモデルを選びます。'],
          ['進捗の確認', 'Studio の「Work」にはミッションの目的、計画、成果物、担当者が表示されます。「Needs you」に質問と許可のリクエストが集まります。', '共有タスクボードで担当者、作業を妨げている問題、レビュー状況を確認します。チームをまたいでメッセージやタスクへのリンクを送れます。'],
          ['作業の再開', 'ドキュメントにはデーモンによる rig の状態の保存と復元の仕組みが説明されています。メンバーごとの復元結果を確認できます。', 'チームを開いて、保存されたタスク、メッセージ、活動履歴を確認します。新しい作業を割り振る前にメンバーの準備状況を確認します。'],
          ['結果の確認', '初期構成にはレビュー担当がいます。Studio では成果物とファイルが関連付けられ、各エージェントのターミナルも表示されます。', 'タスクの変更を開き、差分をレビューして、変更箇所ごとに採用、却下、コメントの追加を行えます。'],
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 の README と Studio の使い方', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'OpenRig のスナップショットと復元の仕組み', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: 'Agent Teams での作業の実行と進捗の確認', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: '両方のツールに同じ小さなタスクを任せる',
      paragraphs: [
        '検証用のGitリポジトリを用意し、両方のツールに同じ依頼を出します。足りない回帰テストを1つ追加するだけでも、誰が作業を担当し、承認依頼がどこに表示され、レビュー担当が検証結果をどう報告するかを比較できます。',
      ],
      example:
        'ページを再読み込みしてもフィルターが保持されることを確認する回帰テストを追加してください。テストファイルの編集は実装担当1人に任せ、レビュー担当には独立してテストを実行してもらってください。変更したファイル、テスト結果、私の判断が必要な点を報告してください。',
      list: {
        ordered: true,
        items: [
          'OpenRig ではドキュメントにある実装担当とレビュー担当の rig から始めます。Studio でミッションを開き、メンバーが承認を待っている場合は「Needs you」を確認します。',
          'Agent Teams ではリーダー、実装担当、レビュー担当を設定します。タスクカードに期待するテスト結果を記入し、実装担当に割り当て、同じカードでレビューの進捗を追います。',
          'どちらのツールでも、レビュー担当が本当にテストを実行したか、タスクを承認する前にその記録を確認できるかを調べます。',
        ],
      },
      sources: [
        { label: 'OpenRig v0.8.4 クイックスタート', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: 'Agent Teams でタスクをレビューして承認する', doc: 'guide/review-and-approve' },
    },
    {
      heading: '自分のチームに合うのはどちら？',
      paragraphs: [
        '役割をYAMLで定義し、ローカルのデーモンを使って長期的なミッションを Studio やターミナルで追いたい場合は OpenRig が向いています。共有ボードでタスクの依存関係を明示し、各タスクに関連するコードの変更を確認して承認したい場合は Agent Teams が向いています。',
        'どちらも実装担当からレビュー担当に作業を引き継げます。複数のチームに同じ手順を広げる前に、どんな検証記録が残るか、必要な管理機能があるかを比べましょう。',
      ],
    },
  ],
  faq: [
    {
      question: 'OpenRig にはGUIがありますか？',
      answer: 'はい。OpenRig v0.8.4 にはローカルのデーモンが配信するブラウザー画面 Studio が含まれます。ミッション、許可のリクエスト、ファイル、エージェントのターミナルを確認できます。従来のターミナルダッシュボードも使えます。',
    },
    {
      question: 'OpenRig では Claude Code と Codex を同じチームで使えますか？',
      answer: 'はい。OpenRig のドキュメントにある初期構成では両方を使います。Agent Teams でも複数の実行環境を併用でき、メンバーごとに選べます。',
    },
    {
      question: 'OpenRig のミッションと Agent Teams のタスクはどう違いますか？',
      answer: 'OpenRig Studio のミッションには継続的な目標、計画、担当者、成果物が記録されます。Agent Teams のタスクはチームボード上の項目で、それぞれ担当者、ステータス、依存関係、レビュー履歴を持ちます。',
    },
  ],
  docs: [
    { label: 'チームを作成する', doc: 'guide/create-team' },
    { label: 'エージェントの実行環境を選ぶ', doc: 'reference/providers-runtimes' },
    { label: 'コードの変更をレビューする', doc: 'guide/code-review' },
  ],
};
