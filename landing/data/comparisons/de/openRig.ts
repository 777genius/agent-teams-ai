import type { GuideContent } from '../../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams und OpenRig für autonome KI-Teams im Vergleich',
  description:
    'Vergleiche Agent Teams und OpenRig für autonome Coding-Teams, von YAML-Rollen und fortlaufenden Missionen bis zu Aufgabenboards, Anbieterwahl und Code-Review.',
  heading: 'Agent Teams oder OpenRig für autonome Coding-Teams?',
  intro: [
    'In Agent Teams und OpenRig gibst du der Teamleitung ein Ziel, delegierst Aufgaben an Spezialisten und verfolgst die Ergebnisse. Entscheidend ist, wie du das Team zusammenstellen, die Arbeit über mehrere Sitzungen hinweg fortsetzen und das Ergebnis prüfen möchtest.',
    'OpenRig definiert Teams in YAML und erfasst längerfristige Ziele als Missionen. Die aktuelle Version bietet neben einem Terminal-Dashboard einen lokalen Arbeitsbereich im Browser namens Studio. In Agent Teams hat jedes Team ein gemeinsames Aufgabenboard. Die Mitglieder können sich teamübergreifend abstimmen und Codeänderungen im selben Arbeitsbereich pro Aufgabe prüfen.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Kanban-Board mit Teamnachrichten und Aufgaben der Agenten',
  sections: [
    {
      heading: 'Einrichtung, Aufgabenverteilung und Review im Vergleich',
      table: {
        head: ['Arbeitsschritt', 'OpenRig', 'Agent Teams'],
        rows: [
          ['Team zusammenstellen', 'Beschreibe die Rollen in einem YAML-Rig. Das Starter-Rig enthält einen Builder und einen Reviewer.', 'Erstelle ein Team in der App und wähle Leitung, Mitglieder sowie deren Laufzeitumgebungen und Modelle aus.'],
          ['Rollen passende Modelle zuweisen', 'Das Starter-Rig nutzt Claude Code und Codex. Bei der Einrichtung kannst du die Prüfung auf den gewünschten Anbieter beschränken.', 'Wähle für jedes Mitglied eine Laufzeitumgebung und ein Modell aus den unterstützten Integrationen, darunter Claude Code, Codex und OpenCode.'],
          ['Fortschritt verfolgen', 'In Studio zeigt „Work“ Missionsziel, Pläne, Ergebnisse und Zuständigkeiten. „Needs you“ bündelt Fragen und Freigabeanfragen.', 'Das gemeinsame Board zeigt Zuständigkeiten, Hindernisse und Review-Status. Mitglieder können Nachrichten und Aufgabenlinks an andere Teams schicken.'],
          ['Arbeit fortsetzen', 'Die Dokumentation beschreibt, wie der Hintergrunddienst den Zustand eines Rigs sichert und wiederherstellt. Er zeigt das Ergebnis der Wiederherstellung für jedes Mitglied an.', 'Öffne das Team, um gespeicherte Aufgaben, Nachrichten und Aktivitäten zu sehen. Prüfe vor neuen Aufträgen, ob die Mitglieder einsatzbereit sind.'],
          ['Ergebnis prüfen', 'Das Starter-Rig sieht einen Reviewer vor. Studio verknüpft Ergebnisse mit Dateien und zeigt das Terminal jedes Agenten.', 'Öffne die Änderungen einer Aufgabe und prüfe den Diff. Einzelne Änderungsblöcke kannst du annehmen, ablehnen oder kommentieren.'],
        ],
      },
      sources: [
        { label: 'README und Einführung in Studio für OpenRig v0.8.4', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'So sichert und rekonstruiert OpenRig den Arbeitsstand', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: 'Aufgaben in Agent Teams starten und verfolgen', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Dieselbe kleine Aufgabe in beiden Anwendungen ausprobieren',
      paragraphs: [
        'Nutze ein temporäres Git-Repository und gib beiden Anwendungen denselben Auftrag. Schon ein fehlender Regressionstest zeigt, wer die Arbeit übernimmt, wo Freigabeanfragen erscheinen und wie der Reviewer seine Ergebnisse belegt.',
      ],
      example:
        'Ergänze einen Regressionstest für einen Filter, der nach dem Neuladen der Seite erhalten bleiben soll. Übertrage einem Agenten die Verantwortung für die Testdatei und lass einen Reviewer den Test unabhängig ausführen. Zeig mir die geänderten Dateien, das Testergebnis und alle offenen Entscheidungen, die ich treffen muss.',
      list: {
        ordered: true,
        items: [
          'Starte in OpenRig mit dem dokumentierten Rig aus Builder und Reviewer. Öffne die Mission in Studio und schau unter „Needs you“ nach, falls ein Mitglied auf eine Freigabe wartet.',
          'Richte in Agent Teams je einen Agenten für Leitung, Umsetzung und Review ein. Halte das erwartete Testergebnis auf einer Aufgabenkarte fest, weise sie dem umsetzenden Agenten zu und verfolge das Review auf derselben Karte.',
          'Prüfe in beiden Anwendungen, ob der Reviewer den Test tatsächlich ausgeführt hat und ob du den Nachweis vor der Freigabe einsehen kannst.',
        ],
      },
      sources: [
        { label: 'Schnellstart für OpenRig v0.8.4', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: 'Eine Aufgabe in Agent Teams prüfen und freigeben', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Welches Werkzeug passt zu deinem Team?',
      paragraphs: [
        'OpenRig eignet sich für Rollen in YAML, einen lokalen Hintergrunddienst und längere Missionen, die du in Studio oder im Terminal verfolgst. Agent Teams bietet dir ein gemeinsames Board, explizite Aufgabenabhängigkeiten und eine Ansicht, in der du die Codeänderungen jeder Aufgabe prüfen und freigeben kannst.',
        'Beide Werkzeuge unterstützen die Übergabe vom umsetzenden Agenten an den Reviewer. Vergleiche die verfügbaren Nachweise und die benötigten Kontrollmöglichkeiten, bevor du denselben Ablauf in mehreren Teams einführst.',
      ],
    },
  ],
  faq: [
    {
      question: 'Hat OpenRig eine grafische Oberfläche?',
      answer: 'Ja. OpenRig v0.8.4 enthält Studio, eine Browseroberfläche, die der lokale Hintergrunddienst bereitstellt. Studio zeigt Missionen, Freigabeanfragen, Dateien und Agententerminals. Das Terminal-Dashboard bleibt verfügbar.',
    },
    {
      question: 'Kann OpenRig Claude Code und Codex im selben Team einsetzen?',
      answer: 'Ja. Das dokumentierte Starter-Rig von OpenRig nutzt beide. Auch in Agent Teams kannst du Laufzeitumgebungen kombinieren und für jedes Mitglied einzeln wählen.',
    },
    {
      question: 'Wie unterscheiden sich Missionen in OpenRig von Aufgaben in Agent Teams?',
      answer: 'Eine Mission in OpenRig Studio hält ein längerfristiges Ziel, den Plan, Zuständigkeiten und Ergebnisse fest. Eine Aufgabe in Agent Teams ist ein Eintrag auf dem Teamboard mit eigener Zuständigkeit, Status, Abhängigkeiten und Review-Verlauf.',
    },
  ],
  docs: [
    { label: 'Ein Team erstellen', doc: 'guide/create-team' },
    { label: 'Laufzeitumgebungen für Agenten auswählen', doc: 'reference/providers-runtimes' },
    { label: 'Codeänderungen prüfen', doc: 'guide/code-review' },
  ],
};
