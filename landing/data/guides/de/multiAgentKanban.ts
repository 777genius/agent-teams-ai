import type { GuideContent } from '../../guidePages';

export const multiAgentKanban: GuideContent = {
  title: 'Kanban-Board für mehrere KI-Agenten | Agent Teams',
  description:
    'Coding-Agenten erstellen und aktualisieren Aufgaben auf dem Kanban-Board. Verfolge, kommentiere und prüfe ihre Arbeit kostenlos auf macOS, Windows und Linux.',
  heading: 'Ein gemeinsames Kanban-Board für mehrere Coding-Agenten',
  intro: [
    'Arbeiten mehrere Coding-Agenten gleichzeitig, verlierst du im Chatverlauf leicht den Überblick. Auf dem Board siehst du, wer woran arbeitet, wo es hakt und welche Ergebnisse du schon prüfen kannst.',
    'In Agent Teams arbeitet das ganze Team direkt auf dem Board. Die Teamleitung erstellt aus deinem Ziel einzelne Aufgaben. Die Agenten aktualisieren sie laufend und du kannst auf jeder Karte eingreifen.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Kanban-Board mit Teamnachrichten und Aufgaben der Agenten',
  sections: [
    {
      heading: 'Was die einzelnen Spalten bedeuten',
      table: {
        head: ['Spalte', 'Bedeutung', 'Dein nächster Schritt'],
        rows: [
          [
            'Todo',
            'Die Aufgabe ist angelegt, aber noch nicht in Arbeit.',
            'Prüfe, ob der Auftrag konkret genug ist.',
          ],
          [
            'In Progress',
            'Ein Agent arbeitet an der Aufgabe.',
            'Achte auf Aktualisierungen und vermeide doppelte Arbeit.',
          ],
          ['Review', 'Das Ergebnis wartet auf Prüfung.', 'Öffne die Aufgabe und lies die Änderungen.'],
          [
            'Done',
            'Der zuständige Agent meldet die Aufgabe als erledigt.',
            'Prüfe den Review-Status, bevor du dich auf das Ergebnis verlässt.',
          ],
          ['Approved', 'Die Prüfung war erfolgreich.', 'Du kannst die Aufgabe als abgeschlossen betrachten.'],
        ],
      },
      paragraphs: [
        '„Done“ und „Approved“ sind bewusst getrennt. Wenn ein Agent seine Arbeit als erledigt meldet, steht die Prüfung des Ergebnisses möglicherweise noch aus.',
      ],
      link: { label: 'Aufgaben starten und verfolgen', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Was du auf einer Karte findest',
      paragraphs: [
        'Jede Karte enthält die Beschreibung, die Zuständigkeit, Kommentare, Anhänge, Abhängigkeiten und den Verlauf der Statusänderungen. Im Aufgabenprotokoll siehst du nur die Werkzeugaufrufe und Nachrichten zu diesem Auftrag. So findest du heraus, warum sich eine Datei geändert hat, ohne die gesamte Sitzung zu durchsuchen.',
        'Erkennt die App Codeänderungen zu einer Aufgabe, kannst du den Diff direkt auf der Karte öffnen. Nimm passende Änderungsblöcke an, lehne andere ab und bitte um eine Korrektur.',
      ],
      link: { label: 'Code pro Aufgabe prüfen', doc: 'guide/code-review' },
    },
    {
      heading: 'So steuerst du die Arbeit über das Board',
      list: {
        items: [
          'Nutze die Schnellaktionen auf der Karte, um eine Aufgabe zu starten, abzuschließen oder zur Prüfung vorzulegen.',
          'Verteile Aufgaben neu, wenn ein Agent frei ist und ein anderer zu viel zu tun hat.',
          'Verknüpfe Aufgaben, wenn eine erst nach Abschluss der anderen beginnen soll.',
          'Schreib Hinweise als Kommentar auf die Karte. So bleiben sie direkt bei der Aufgabe und gehen im Chat nicht unter.',
          'Lege selbst eine Aufgabe an oder beschreibe sie der Teamleitung und hänge einen Screenshot an.',
          'Ziehe zusammengehörige Aufgaben mit der Maus in einen gemeinsamen Ordner.',
        ],
      },
    },
    {
      heading: 'So bleibt das Board übersichtlich',
      paragraphs: [
        'Eine gute Aufgabe ist klein genug, um sie zügig abzuschließen, und konkret genug, um das Ergebnis zu prüfen. Halte auch fest, wie die Prüfung ablaufen soll. Wenn die Teamleitung zu allgemeine Karten schreibt, bitte sie zum Beispiel um diese Aufteilung.',
      ],
      example:
        'Erstelle je eine Aufgabe für die API-Änderung, das Formular und die Tests. Jede Aufgabe soll sich einzeln prüfen lassen. Poste den Testbefehl und das Ergebnis auf der jeweiligen Karte, bevor du die Aufgabe abschließt.',
    },
    {
      heading: 'Wenn mehrere Agenten parallel arbeiten',
      paragraphs: [
        'Unabhängige Aufgaben können gleichzeitig laufen. Konflikte drohen, wenn zwei Agenten dieselben Dateien bearbeiten. Grenze den Arbeitsbereich jeder Aufgabe klar ein, lege bei Bedarf eine Reihenfolge über Abhängigkeiten fest oder lass OpenCode-Agenten in eigenen Git-Worktrees arbeiten. Wenn sich in der Review-Spalte mehr Aufgaben sammeln, als du prüfen kannst, pausiere das Team. Weitere Agenten helfen an dieser Stelle kaum.',
      ],
      link: { label: 'Git und Worktrees einsetzen', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Muss ich die Karten selbst verschieben?',
      answer:
        'Nein. Die Agenten aktualisieren den Aufgabenstatus während der Arbeit über die Board-Werkzeuge. Du kannst Status, Zuständigkeit und Freigabe auch selbst auf dem Board ändern.',
    },
    {
      question: 'Kann ich das Board mit nur einem Agenten nutzen?',
      answer:
        'Ja. Im Solomodus besteht das Team aus einem Agenten. Er erstellt seine eigenen Aufgaben und zeigt den Fortschritt auf demselben Board an.',
    },
    {
      question: 'Wo werden die Daten des Boards gespeichert?',
      answer:
        'Auf deinem Rechner. Die App speichert Aufgabendateien und Teamdaten in lokalen Ordnern. Sie liegen auf keinem Server von Agent Teams.',
    },
  ],
  docs: [
    { label: 'Arbeitsablauf der Agenten', doc: 'guide/agent-workflow' },
    { label: 'Prüfen und freigeben', doc: 'guide/review-and-approve' },
    { label: 'Konzepte und Begriffe', doc: 'reference/concepts' },
    { label: 'Schnellstart', doc: 'guide/quickstart' },
  ],
};
