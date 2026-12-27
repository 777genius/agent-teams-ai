import type { GuideContent } from '../../guidePages';

export const claudeCode: GuideContent = {
  title: 'Claude Code im Team oder die Desktop-App Agent Teams?',
  description:
    'Vergleiche die Teamfunktion von Claude Code mit der Oberfläche von Agent Teams. So unterscheiden sich Terminal, Modellwahl, gemeinsame Aufgaben und Code-Review.',
  heading: 'Claude Code im Team und die Desktop-App Agent Teams im Vergleich',
  intro: [
    'Anthropic bietet in Claude Code eine experimentelle Teamfunktion an. Agent Teams ist eine unabhängige Desktop-App, in der du Claude Code, Codex und OpenCode gemeinsam nutzen kannst. In beiden Fällen teilen sich Teamleitung und Mitglieder eine Aufgabenliste und können Nachrichten austauschen.',
    'Wenn du bereits im Terminal mit Claude Code arbeitest und zwei Agenten einen Fehler untersuchen sollen, fang dort an. Möchtest du die Korrektur an Codex vergeben und die Änderungen direkt auf der Aufgabenkarte prüfen, eignet sich die Desktop-App.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Auswahl von KI-Anbietern und Modellen für jedes Teammitglied',
  sections: [
    {
      heading: 'Was ändert sich mit der grafischen Oberfläche?',
      table: {
        head: ['Arbeitsschritt', 'Integrierte Teamfunktion von Claude Code', 'Desktop-App Agent Teams'],
        rows: [
          ['Team starten', 'Aktiviere die experimentelle Funktion und bitte Claude in einer interaktiven Sitzung, ein Team zusammenzustellen.', 'Öffne ein Projekt, erstelle ein Team, wähle die Leitung und konfiguriere vor dem Start die Mitglieder.'],
          ['Modelle auswählen', 'Gib bei der Beschreibung des Teams an, welches Claude-Modell ein Mitglied nutzen soll.', 'Wähle Laufzeitumgebung und Modell pro Mitglied. Ein Claude-Code-Agent kann das Team leiten und ein Codex-Agent das Review übernehmen.'],
          ['Diskussion verfolgen', 'Wähle ein Mitglied in der Agentenansicht des Terminals oder nutze in unterstützten Terminals geteilte Fenster.', 'Lies Aufgabenkommentare, schreib einem Mitglied direkt oder starte einen Gruppenchat.'],
          ['Ergebnis prüfen', 'Lass die Prüfer ihre Erkenntnisse abgleichen und die Teamleitung eine Zusammenfassung erstellen. Hooks können beim Abschluss Prüfungen erzwingen.', 'Lies das Ausführungsprotokoll und prüfe den Diff der Aufgabe. Hinterlasse Kommentare oder entscheide, welche Änderungsblöcke du übernimmst.'],
        ],
      },
      sources: [
        { label: 'Anthropics Dokumentation zur Teamfunktion von Claude Code', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Laufzeitumgebungen und Modelle in Agent Teams', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Einen Fehler mit Claude Code untersuchen, ohne Dateien zu ändern',
      paragraphs: [
        'Laut Anthropic aktivierst du Teams mit CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1. Starte mit dieser Einstellung eine interaktive Claude-Code-Sitzung und beschreibe die Rollen. Im Modus „in-process“ reicht ein Terminal. So kannst du den Ablauf ausprobieren, bevor du geteilte Fenster einrichtest.',
        'Wenn zwei Ursachen infrage kommen, lass jeden Agenten die Erklärung des anderen hinterfragen. Fordere für jede These einen Dateiverweis und eine Beobachtung an, die sie widerlegen würde.',
      ],
      example:
        'Erstelle ein Team und untersuche, warum ein gespeicherter Filter nach dem Neuladen verschwindet. Ein Agent soll nachverfolgen, wie die App Einstellungen speichert, ein anderer, wie die Seite sie wiederherstellt. Ändert keine Dateien, tauscht eure Erkenntnisse aus und nennt mir einen Test, der die beiden Ursachen unterscheidet.',
      sources: [
        { label: 'Teamfunktion aktivieren', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: 'Anzeigemodi im Terminal', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: 'Umsetzung und Review in der Desktop-App ausprobieren',
      list: {
        ordered: true,
        items: [
          'Öffne ein temporäres Git-Testprojekt. Verbinde die gewünschten Laufzeitumgebungen und prüfe den Modellzugang jedes Mitglieds.',
          'Wähle einen Claude-Code-Agenten für die Leitung und je einen Agenten für Umsetzung und Review. Wähle für das Review eine andere Laufzeitumgebung, wenn ein zweites Modell die Änderung beurteilen soll.',
          'Lass die Teamleitung den fehlschlagenden Filtertest und das erwartete Ergebnis auf einer Karte festhalten. Nur der für die Umsetzung zuständige Agent soll die Dateien bearbeiten.',
          'Lass den Reviewer den Test nach der Korrektur ausführen. Öffne die Karte und vergleiche das gemeldete Ergebnis vor der Freigabe mit dem tatsächlichen Diff.',
        ],
      },
      link: { label: 'Eine Aufgabe in der Desktop-App prüfen', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Wann eine Sitzung reicht',
      paragraphs: [
        'Bei einem Tippfehler oder einer offensichtlichen Änderung an einer einzelnen Zeile dauert es oft länger, mehrere Agenten einzuweisen, als die Korrektur selbst zu prüfen. Außerdem beansprucht jedes aktive Mitglied Modellkapazität. Starte mit einer Claude-Code-Sitzung oder im Solomodus der App. Hol einen Reviewer dazu, sobald es eine konkrete Frage gibt.',
      ],
    },
  ],
  faq: [
    {
      question: 'Ist Agent Teams eine offizielle Claude-Code-Oberfläche von Anthropic?',
      answer:
        'Nein. Es ist eine unabhängige Open-Source-App mit eigener Teamverwaltung, eigenem Aufgabenboard und eigener Review-Ansicht. Claude Code ist eine der unterstützten Laufzeitumgebungen.',
    },
    {
      question: 'Brauche ich tmux für Teams in Claude Code?',
      answer:
        'Nein. Du kannst die Mitglieder im Hauptterminal auswählen. Für getrennte Fensterbereiche beschreibt Anthropic Optionen mit tmux und iTerm2.',
    },
    {
      question: 'Kann ich meine Claude-Code-Anmeldung in der Desktop-App weiterverwenden?',
      answer:
        'Ja. Die App kann Claude Code mit einer bestehenden Anmeldung oder einem API-Schlüssel nutzen. Nutzungslimits und Gebühren des Anbieters gelten weiterhin. Wer eine andere Laufzeitumgebung nutzt, braucht dort einen eigenen Zugang.',
    },
  ],
  docs: [
    { label: 'Claude Code einrichten', doc: 'guide/runtime-setup' },
    { label: 'Dein erstes Team erstellen', doc: 'guide/create-team' },
    { label: 'Codeänderungen prüfen', doc: 'guide/code-review' },
  ],
};
