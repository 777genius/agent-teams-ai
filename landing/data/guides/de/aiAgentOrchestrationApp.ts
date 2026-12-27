import type { GuideContent } from '../../guidePages';

export const aiAgentOrchestrationApp: GuideContent = {
  title: 'KI-Agenten orchestrieren mit der Desktop-App Agent Teams',
  description:
    'Mit der kostenlosen Open-Source-App für macOS, Windows und Linux koordinierst du KI-Agenten, verteilst Rollen, verfolgst Übergaben und gibst Ergebnisse frei.',
  heading: 'KI-Agenten in einer Desktop-App orchestrieren',
  intro: [
    'Wer mehrere KI-Agenten koordiniert, hat auch abseits des Codes einiges zu tun. Wie lässt sich ein Ziel in Aufgaben aufteilen? Wer übernimmt welche Aufgabe und gibt das Ergebnis weiter? Wo stockt die Arbeit und wann ist sie abgeschlossen?',
    'Mit Agent Teams steuerst du das alles in einem Fenster auf deinem Rechner. Du beschreibst der Teamleitung das gewünschte Ergebnis. Sie verteilt die Aufgaben, meldet Ergebnisse und Hindernisse und legt dir die Entscheidungen vor, die du selbst treffen möchtest.',
  ],
  screenshot: 'screenshots/2.png',
  screenshotAlt: 'Organigramm mit Teams, Agenten und laufenden Aufgaben',
  sections: [
    {
      heading: 'Vom Ziel zum geprüften Ergebnis',
      list: {
        ordered: true,
        items: [
          'Du erklärst der Teamleitung das Ziel, die Grenzen des Auftrags und die erwarteten Prüfungen.',
          'Die Teamleitung erstellt Aufgaben und verteilt sie nach den Rollen im Team.',
          'Die Agenten arbeiten parallel, tauschen Nachrichten aus und aktualisieren ihre Aufgaben.',
          'Ein Agent prüft das Ergebnis und gibt fehlerhafte Teile zur Korrektur zurück.',
          'Die Teamleitung berichtet, was erledigt ist, und fragt bei dir nach, wenn etwas über den Auftrag hinausgeht.',
        ],
      },
      link: { label: 'Von der Installation zur ersten delegierten Aufgabe', doc: 'guide/quickstart' },
    },
    {
      heading: 'Rollen, Teams und Übergaben',
      paragraphs: [
        'Starte mit je einem Agenten für Leitung, Umsetzung und Prüfung. So siehst du, wie die Aufgabenverteilung und das Review funktionieren. Ein Team kann bis zu 30 Agenten umfassen. Mit jedem weiteren Agenten steigen aber auch die Menge an Protokollen, die Nutzung der Modelldienste und das Risiko von Konflikten.',
        'An größeren Projekten können mehrere Teams arbeiten. Hängt eine Aufgabe von einem anderen Team ab, können Agenten dort direkt nachfragen und die Antwort im eigenen Team teilen. Du kannst Teams zu Abteilungen oder Gruppen zusammenfassen und ihren Status und Fortschritt live auf einer Karte verfolgen.',
      ],
      link: { label: 'Ein Team erstellen', doc: 'guide/create-team' },
    },
    {
      heading: 'Wie selbstständig dürfen die Agenten arbeiten?',
      paragraphs: [
        'Bei Routineänderungen kannst du die Agenten selbstständig arbeiten lassen. Bei sensiblem Code, Git-Aktionen oder Releases kannst du genauer festlegen, welche Schritte du selbst freigeben möchtest.',
      ],
      list: {
        items: [
          'Gib unterstützte Werkzeugaufrufe einzeln oder automatisch frei. Die automatische Freigabe ist voreingestellt. Prüfe die Einstellung vor dem ersten Start.',
          'Lass dich benachrichtigen, wenn eine Aufgabe fertig ist, ein Agent auf deine Antwort wartet oder ein Fehler auftritt.',
          'Auf der Seite „Attention“ findest du Aufgaben und ungelesene Nachrichten aus allen Teams, die deine Aufmerksamkeit erfordern.',
          'Lege Monatsbudgets für Token oder geschätzte Kosten fest und richte Warnungen ein.',
        ],
      },
      link: { label: 'Benachrichtigungskanäle', doc: 'guide/notification-channels' },
    },
    {
      heading: 'Wiederkehrende Aufgaben planen',
      paragraphs: [
        'Du kannst Einsätze einzelner Agenten oder ganzer Teams planen, auch mit Wiederholungen und Zeitzone. Jeder Zeitplan zeigt die nächsten Termine und den Verlauf bisheriger Durchläufe. Mit Teamvorlagen übernimmst du Rollen und Anweisungen, ohne alte Aufgaben oder Gespräche zu kopieren.',
      ],
    },
    {
      heading: 'Warum eine Desktop-App?',
      paragraphs: [
        'Deine Projekte, Laufzeitumgebungen und Anmeldungen liegen bereits auf deinem Rechner. Die App erkennt installierte Versionen von Claude Code, Codex und OpenCode, liest das lokale Projekt und speichert die Teamdaten auf der Festplatte. Terminal, Code-Editor und Diff-Ansicht findest du im selben Fenster.',
        'Auch beim lokalen Arbeiten können Daten an externe Dienste gehen. Nutzt ein Agent ein gehostetes Modell, erhält der Anbieter den benötigten Kontext. Wenn du Modellanfragen auf deiner eigenen Hardware verarbeiten möchtest, kannst du einen lokalen Server wie Ollama oder LM Studio anbinden. Das Modell muss Werkzeugaufrufe zuverlässig ausführen können.',
      ],
      link: { label: 'Welche Daten bleiben lokal?', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: 'Ist die App nur zum Programmieren gedacht?',
      answer:
        'Nein. Neben der Softwareentwicklung unterstützt sie auch andere Projektarbeit. Es gibt zum Beispiel Vorlagen für Vertrieb, Support, Betriebsabläufe und Lernen.',
    },
    {
      question: 'Was kostet die App?',
      answer:
        'Die App ist kostenlos und quelloffen. Du kannst ohne Anmeldung oder API-Schlüssel mit einem kostenlosen Modell beginnen. Kostenpflichtige Modelle rechnet der jeweilige Anbieter ab.',
    },
    {
      question: 'Was kann ich tun, wenn ein Agent nicht weiterkommt?',
      answer:
        'Öffne die Diagnose in der Statusansicht, schreib dem Agenten eine Nachricht oder starte ihn neu. Wenn die Arbeit ins Stocken gerät, kann die App auch einen kurzen Hinweis an den Agenten senden. Die Häufigkeit dieser Hinweise ist begrenzt.',
    },
  ],
  docs: [
    { label: 'Installation', doc: 'guide/installation' },
    { label: 'Arbeitsablauf der Agenten', doc: 'guide/agent-workflow' },
    { label: 'Beispiele für Teamaufträge', doc: 'guide/team-brief-examples' },
    { label: 'MCP-Integration', doc: 'guide/mcp-integration' },
  ],
};
