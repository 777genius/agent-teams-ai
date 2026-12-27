import type { GuideContent } from '../../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams und Gas Town für KI-Entwicklungsteams im Vergleich',
  description: 'Vergleiche Agent Teams, Gas Town und das Gastown-Paket für Gas City bei Aufgabenverteilung, gespeicherten Arbeitsständen, Git-Isolation und Code-Reviews.',
  heading: 'Agent Teams oder Gas Town?',
  intro: [
    'In beiden Anwendungen gibst du einem Koordinator ein Ziel und verfolgst, wie Coding-Agenten ihre Aufträge bearbeiten. Gas Town nennt Repositories „Rigs“, erfasste Vorgänge „Beads“ und Gruppen von Vorgängen „Convoys“. In Agent Teams arbeiten eine Teamleitung und namentlich benannte Mitglieder gemeinsam an Aufgaben auf einem Board.',
    'Richtest du Gas Town neu ein? Die Entwickler empfehlen das Gastown-Paket für Gas City. Es behält die bekannten Rollen bei und bietet zusätzliche Ausführungsmöglichkeiten. Laut README erhält Gas City neue Funktionen, Fehlerbehebungen und Releases zuerst.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Kanban-Board mit Teamnachrichten und Aufgaben der Agenten',
  sections: [
    {
      heading: 'Aufgaben verteilen, Fortschritt verfolgen und Ergebnisse prüfen',
      table: {
        head: ['Frage', 'Gas Town', 'Agent Teams'],
        rows: [
          ['Wer teilt die Arbeit auf?', 'Der Mayor koordiniert die Arbeit über mehrere Rigs hinweg. Ein Convoy bündelt zusammengehörige Beads, damit du ihren Fortschritt gemeinsam verfolgen kannst.', 'Die Teamleitung leitet aus einem Ziel Aufgaben ab, weist sie Mitgliedern zu und koordiniert die Arbeit über Statusmeldungen und Direktnachrichten.'],
          ['Wo arbeiten Agenten parallel?', 'Polecats arbeiten in Git-Worktrees. Gas Town erfasst den Arbeitsstand, damit Agenten nach einem Neustart anknüpfen können.', 'Mitglieder können im selben Arbeitsverzeichnis arbeiten. Für OpenCode-Agenten stehen separate Git-Worktrees zur Verfügung.'],
          ['Wie werden Änderungen integriert?', 'Die Refinery verwaltet die Merge-Warteschlange eines Rigs.', 'Öffne den Diff einer Aufgabe in der App, prüfe einzelne Änderungsblöcke und entscheide, was übernommen werden kann.'],
          ['Was ist für die Einrichtung nötig?', 'Für den Standardablauf der eigenständigen Version nennt Gas Town Git, Dolt und tmux. Gas City bietet weitere Ausführungsmöglichkeiten.', 'Erstelle ein Team in der App und verbinde die Laufzeitumgebungen und Modelle, die jedes Mitglied verwenden soll.'],
        ],
      },
      sources: [
        { label: 'Gas Town zu Rollen, Einrichtung und Convoys', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: 'Umstieg von Gas Town auf Gas City', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Git-Worktrees in Agent Teams', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: 'Dieselbe Änderung mit beiden Koordinatoren ausprobieren',
      paragraphs: [
        'Nutze ein temporäres Git-Repository mit einem Parser und einigen Tests. Lass beide Koordinatoren die Parserkorrektur und die zugehörigen Regressionstests in Aufgaben mit eindeutigen Zuständigkeiten aufteilen. Prüfe, ob der umsetzende Agent die fehlerauslösende Eingabe an den Reviewer weitergeben kann, ohne dass du sie zwischen Sitzungen kopierst.',
        'Sieh dir in Gas Town die Beads im Convoy an und verfolge die Integration im Rig. Öffne in Agent Teams das Aufgabenboard, prüfe die Zuständigkeiten und gleiche die Änderungen mit dem ursprünglichen Auftrag ab. Vergleiche anschließend, wie leicht du die verantwortlichen Agenten, den fehlschlagenden Test und die zum Merge bereiten Änderungen findest.',
      ],
      example: 'Korrigiere den Parser, sodass Kommas innerhalb von Feldern in Anführungszeichen erhalten bleiben. Übertrage einem Agenten die Umsetzung und einem zweiten den Regressionstest. Gib die genaue fehlerauslösende Eingabe weiter, dokumentiere den erfolgreichen Test und lass das übrige Verhalten des Parsers unverändert.',
      link: { label: 'Aufgaben in Agent Teams prüfen', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: 'Sind Gas Town und Gas City dasselbe?',
      answer: 'Gas Town ist das ursprüngliche Werkzeug. Gas City ist eine eigenständige Plattform mit einem Gastown-Paket, das die vertrauten Rollen und Abläufe bietet. Für neue Installationen empfiehlt das Gas-Town-Team dieses Paket.',
    },
    {
      question: 'Kann ich in Agent Teams für jedes Mitglied ein anderes Modell oder eine andere Laufzeitumgebung wählen?',
      answer: 'Ja. Die Mitglieder können unterschiedliche Laufzeitumgebungen und Modelle nutzen. Welche verfügbar sind, hängt von der jeweiligen Umgebung und der Verbindung zum Anbieter ab.',
    },
  ],
  docs: [
    { label: 'Ein Agententeam erstellen', doc: 'guide/create-team' },
    { label: 'Beispiele für Teamaufträge', doc: 'guide/team-brief-examples' },
    { label: 'Anbieter und Laufzeitumgebungen', doc: 'reference/providers-runtimes' },
  ],
};
