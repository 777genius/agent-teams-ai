import type { GuideContent } from '../../guidePages';

export const paperclip: GuideContent = {
  title: 'Agent Teams と Paperclip を比較｜AIエージェントのオーケストレーション',
  description: 'Paperclip と Agent Teams の目標管理、エージェントの実行スケジュール、予算管理、リアルタイムの連携、タスク単位のコードレビューを比較します。',
  heading: 'Agent Teams と Paperclip の違い',
  intro: [
    'Paperclip は組織全体の目標、エージェント、割り当て済みの課題、支出を一元管理できます。Agent Teams はリーダーとメンバーがプロジェクトの進行中に作業を分担し、メッセージを交換しながら変更をレビューできる共通の作業環境を提供します。',
    'どちらもエージェントに作業を任せられます。大きな違いは、管理する人が何に時間を使うかです。Paperclip は組織全体で継続的な業務を管理することに、Agent Teams はチームの稼働中に作業の引き継ぎを追い、成果を確認することに重点を置いています。',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'タスクと進捗状況を表示した Agent Teams のかんばんボード',
  sections: [
    {
      heading: '2つのツールの作業手順を比較',
      table: {
        head: ['比較項目', 'Paperclip', 'Agent Teams'],
        rows: [
          ['何を軸に作業を整理する？', '会社の目標、プロジェクト、組織図上の役割、割り当てられた課題を使います。', 'チームの目標、名前を付けたリーダーとメンバー、共有ボード上で関連付けたタスクを使います。'],
          ['エージェントはいつ動く？', 'ハートビートにより、予定時刻やタスクの割り当て後、追加の連絡があったときなどにエージェントが起動します。', '稼働中のチームのリーダーが作業を割り振り、メンバーがタスクを更新してメッセージで引き継ぎます。'],
          ['支出をどう管理する？', '会社、エージェント、プロジェクト単位で予算を設定します。報告された支出がしきい値に達すると、通知や一時停止を行えます。', '実行環境が報告するトークン使用量や費用を確認し、作業手順に応じて利用可能な予算設定を使います。'],
          ['成果をどうレビューする？', '課題のスレッド、成果物、設定した承認ステップを作業記録として使います。', 'タスクから変更を確認し、差分の該当箇所ごとに採用、却下、コメントの追加を行えます。'],
        ],
      },
      sources: [
        { label: 'Paperclip の組織、タスク、ハートビート', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Paperclip の費用と予算管理', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Paperclip の承認手順', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Agent Teams のコードレビュー', doc: 'guide/code-review' },
    },
    {
      heading: '管理したい作業に合わせて選ぶ',
      paragraphs: [
        '毎週のメンテナンス作業を管理するなら、Paperclip で継続的な役割を割り当て、作業の発生時にエージェントを起動し、報告された支出を確認できます。慎重に扱いたい変更には事前承認を求めることもできます。',
        '半日ほどのデバッグ作業なら、小さな検証用リポジトリで Agent Teams を試しましょう。1人がバグを再現し、もう1人が修正を実装し、3人目が独立して検証します。ボードで引き継ぎを追い、準備ができたら差分を確認します。',
        '公平に比較するために、同じコードから始め、可能なら同じモデルを使いましょう。自分の判断が必要だった箇所、検証記録が残った場所、後から結果を検証できるかどうかを記録します。',
      ],
      example: '同じリクエストが2回届いてもレコードが重複しないようにしてください。まず失敗するテストを用意し、実装担当を1人決めてください。レビュー担当には再試行時の挙動と従来の正常な処理の両方を確認してもらってください。デプロイは人間に任せてください。',
      link: { label: 'Agent Teams での作業の実行と進捗の確認', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: 'Paperclip のハートビートとは何ですか？',
      answer: 'スケジュールやタスクの割り当てなど、対応するイベントをきっかけにエージェントが実行されることです。Paperclip はハートビートを通じて、取り組むべき作業とその背景をエージェントに渡します。',
    },
    {
      question: 'どちらも複数のエージェント実行環境に対応していますか？',
      answer: 'はい。Paperclip はアダプターを使います。Agent Teams では設定済みの実行環境とモデルをメンバーごとに選べます。必要な連携方法と認証方法にそれぞれのツールが対応しているか確認してください。',
    },
  ],
  docs: [
    { label: 'チームを作成する', doc: 'guide/create-team' },
    { label: 'プロバイダーと実行環境を比較する', doc: 'reference/providers-runtimes' },
    { label: '作業をレビューして承認する', doc: 'guide/review-and-approve' },
  ],
};
