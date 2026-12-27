import type { GuideContent } from '../../guidePages';

export const claudeCodeAgentTeamsGui: GuideContent = {
  title: 'Desktop-GUI für Claude Code | Agent Teams',
  description:
    'Steuere ein Team von Claude-Code-Agenten in einer kostenlosen App für macOS, Windows und Linux. Aufgaben, Nachrichten, Protokolle und Diffs in einem Fenster.',
  heading: 'Eine grafische Oberfläche für Agententeams mit Claude Code',
  intro: [
    'Einer einzelnen Claude-Code-Sitzung im Terminal kannst du leicht folgen. Arbeiten mehrere Agenten am selben Projekt, wird es schwieriger. Wer hat welche Aufgabe übernommen? Wer wartet auf eine Antwort? Was hat sich im Code geändert?',
    'Agent Teams ist eine kostenlose, quelloffene Desktop-App, die dir das alles in einem Fenster zeigt. Sie ist ein eigenständiges Projekt und gehört nicht zu Claude Code. Claude Code läuft weiterhin auf deinem Rechner und kommuniziert mit dem Modellanbieter. Die App ergänzt die Teamleitung, Agenten mit eigenen Rollen, ein Aufgabenboard, Nachrichten, Protokolle und Code-Reviews.',
  ],
  screenshot: 'screenshots/8.png',
  screenshotAlt: 'Aufgabendetails mit Anhängen und Ausführungsprotokollen',
  sections: [
    {
      heading: 'Was du in der Oberfläche sehen und tun kannst',
      list: {
        items: [
          'Verfolge Aufgaben auf einem Kanban-Board, das die Agenten während der Arbeit aktualisieren.',
          'Öffne eine Aufgabe und sieh dir Beschreibung, Zuständigkeit, Kommentare, Anhänge und Ausführungsprotokolle an.',
          'Schreib der Teamleitung oder einzelnen Agenten direkt oder starte einen Gruppenchat.',
          'Prüfe den Diff einer Aufgabe. Du kannst einzelne Änderungsblöcke annehmen oder ablehnen und Kommentare hinterlassen.',
          'Wenn ein Agent nicht startet, prüfe den Startstatus und die Diagnose. Bei unterstützten Agenten kannst du den Start einzeln wiederholen, ohne das ganze Team neu zu starten.',
          'Sieh nach, welche Hintergrunddienste die Agenten gestartet haben, öffne deren URLs oder stoppe die Dienste.',
        ],
      },
      link: { label: 'So arbeiten Agenten in der App', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Ein Team mit Claude Code einrichten',
      list: {
        ordered: true,
        items: [
          'Installiere die App und öffne den Projektordner, in dem die Agenten arbeiten sollen. Am besten eignet sich ein Git-Projekt, da die Diff-Ansicht Git benötigt.',
          'Lass die App Claude Code erkennen. Falls du noch nicht angemeldet bist, melde dich in der App an oder führe „claude auth login“ im Terminal aus.',
          'Erstelle ein Team mit je einem Agenten für Leitung, Umsetzung und Prüfung. Wähle für jeden ein Claude-Modell oder übernimm die Standardeinstellung von Claude Code.',
          'Lege fest, wie selbstständig die Agenten arbeiten dürfen. Werkzeugaufrufe werden standardmäßig automatisch freigegeben. Deaktiviere diese Option in den Starteinstellungen, wenn du die Anfragen selbst prüfen möchtest und die gewählte Laufzeitumgebung das unterstützt.',
          'Starte das Team und gib der Teamleitung deinen Auftrag.',
        ],
      },
      link: { label: 'Claude Code einrichten', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Einen Auftrag formulieren, den die Teamleitung aufteilen kann',
      paragraphs: [
        'Die Teamleitung leitet die Aufgaben aus deinem Ziel ab. Deshalb ist ein klarer Auftrag wichtiger als die Zahl der Agenten. Beschreibe das gewünschte Ergebnis, welche Teile des Codes geändert werden dürfen, was unangetastet bleiben soll und wie das Team das Ergebnis prüfen soll.',
      ],
      example:
        'Ergänze auf der Berichtsseite einen CSV-Export. Beschränke die Änderungen auf das Berichtsmodul und lass die Authentifizierung unverändert. Lass den Reviewer den Export mit einer großen Datei testen. Frag mich, bevor du den Auftrag erweiterst, und schick mir anschließend das Testergebnis.',
      link: { label: 'Weitere Beispiele für Teamaufträge', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Wann lohnt sich ein Team?',
      paragraphs: [
        'Ein Team lohnt sich, wenn sich Teilaufgaben unabhängig bearbeiten lassen oder ein Agent die Arbeit eines anderen prüfen soll. Ein Team verbraucht allerdings mehr Token als ein einzelner Agent. Bearbeiten zwei Agenten dieselbe Datei, können sie sich in die Quere kommen.',
        'Nutze für kleine Korrekturen den Solomodus. Auch mit nur einem Agenten stehen dir Board, Protokolle und Review zur Verfügung. Wächst der Auftrag, kannst du später weitere Agenten hinzufügen.',
      ],
    },
    {
      heading: 'Wohin gelangt dein Code?',
      paragraphs: [
        'Teams, Aufgaben und Nachrichten werden lokal gespeichert. Agent Teams betreibt keinen Cloud-Dienst, der deinen Code speichert. Claude Code sendet weiterhin Prompts und die benötigten Dateiinhalte an den Modellanbieter. Dabei gelten dessen Bedingungen.',
      ],
      link: { label: 'Datenschutz und lokale Daten', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'Ist das die integrierte Teamfunktion von Claude Code?',
      answer:
        'Nein. Agent Teams ist eine eigenständige Open-Source-App für den Desktop. Sie unterstützt Claude Code als eine von mehreren Laufzeitumgebungen und hat ein eigenes Board, ein Nachrichtensystem und einen eigenen Review-Ablauf.',
    },
    {
      question: 'Kann ich meinen vorhandenen Claude-Zugang verwenden?',
      answer:
        'Ja. Du kannst dich über Claude Code anmelden oder einen API-Schlüssel verwenden. Die App selbst ist kostenlos. Für Nutzungslimits und Kosten gelten deine Vereinbarungen mit dem Anbieter.',
    },
    {
      question: 'Müssen alle Agenten Claude verwenden?',
      answer:
        'Nein. Du kannst das gesamte Team mit Claude Code betreiben oder für einzelne Agenten ein Modell über Codex oder OpenCode auswählen.',
    },
  ],
  docs: [
    { label: 'Schnellstart', doc: 'guide/quickstart' },
    { label: 'Ein Team erstellen', doc: 'guide/create-team' },
    { label: 'Code-Review', doc: 'guide/code-review' },
    { label: 'Fehlerbehebung', doc: 'guide/troubleshooting' },
  ],
};
