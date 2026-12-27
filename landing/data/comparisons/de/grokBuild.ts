import type { GuideContent } from '../../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams und Grok Build (ehemals Cursor) im Vergleich',
  description:
    'Vergleiche Agent Teams und Grok Build für autonome Coding-Teams. Erfahre, wie gemeinsame Projekte, Modellwahl, Ausführung in der Cloud und Code-Reviews funktionieren.',
  heading: 'Agent Teams oder Grok Build (ehemals Cursor)?',
  intro: [
    'Grok Build vereint die frühere Entwicklungsumgebung Cursor und die Terminaloberfläche von Grok Build in einem Produkt. In „Projects“ teilen Menschen Pläne, Aufgaben und Kontext, während Koordinatoren die Programmierarbeit an Cloud-Agenten delegieren.',
    'Agent Teams organisiert Agenten in Teams mit einer Leitung, klar benannten Rollen und einem gemeinsamen Aufgabenboard. Du kannst für jedes Mitglied eine Laufzeitumgebung und ein Modell wählen, die Arbeit teamübergreifend verteilen und Änderungen direkt bei der zugehörigen Aufgabe prüfen.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Kanban-Board in Agent Teams mit Aufgaben und ihrem aktuellen Status',
  sections: [
    {
      heading: 'Wie die beiden Anwendungen autonome Arbeit organisieren',
      table: {
        head: ['Arbeitsschritt', 'Grok Build', 'Agent Teams'],
        rows: [
          ['Auftrag erteilen', 'Beschreibe dem Projektkoordinator eine Funktion oder Migration. Er plant die Arbeit und delegiert sie an Agenten.', 'Gib der Teamleitung ein Ziel vor, lege die Rollen fest und lass das Team die Arbeit in Aufgaben aufteilen.'],
          ['Arbeit verteilen', 'Jede Person hat im gemeinsamen Projekt einen eigenen Koordinator. Die Koordinatoren können sich Nachrichten schicken. Die Beteiligten teilen Projektkontext und Pläne.', 'Weise die Arbeit bestimmten Agententeams zu. Auf dem Board sehen alle Mitglieder Zuständigkeiten und Abhängigkeiten. Sie können auch Anfragen an andere Teams schicken.'],
          ['Modelle und Laufzeitumgebungen wählen', 'Wähle aus den Modellen, die die Agentenumgebung von Grok Build unterstützt. Dazu gehören auch Modelle anderer Anbieter.', 'Wähle für jedes Mitglied eine Laufzeitumgebung und ein Modell. So können etwa Umsetzung und Review in unterschiedlichen Umgebungen stattfinden.'],
          ['Ausführungsort wählen', 'Projects nutzt Cloud Agents. Muss der Koordinator auf deinem Rechner testen, kann er einen lokalen Agenten starten.', 'Öffne ein Projekt in der App und konfiguriere die Laufzeitumgebung jedes Mitglieds. Wohin Modellanfragen gehen, hängt vom angebundenen Anbieter ab.'],
          ['Ergebnis prüfen', 'Prüfe Änderungen mit Agent Review und hol dir Feedback zum Diff.', 'Öffne die zugehörige Aufgabe, prüfe den Diff und nimm vor der Freigabe einzelne Änderungsblöcke an oder lehne sie ab.'],
        ],
      },
      sources: [
        { label: 'Projects und Koordinatoren in Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Agent Review in Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Ankündigung zur Umstellung von Cursor', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Laufzeitumgebungen und Modelle in Agent Teams einrichten', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Dieselbe Migration in beiden Anwendungen ausprobieren',
      example:
        'Teile die Liste der Issues in Seiten auf. Trenne API- und UI-Änderungen. Lass den für die API zuständigen Agenten das Antwortformat festlegen. Ein Reviewer soll den Fall einer leeren Liste prüfen und bestätigen, dass die Tests bestanden sind. Zeig mir die geänderten Dateien und sag mir, wo du eine Entscheidung von mir brauchst.',
      paragraphs: [
        'Öffne in Grok Build ein Projekt für das Repository und gib dem Koordinator den Auftrag. Verfolge die Arbeit der gestarteten Agenten und prüfe danach den Diff und die Testergebnisse. Wenn du eine weitere Person zur Entwicklung einlädst, kann sie im selben Projekt mit einem eigenen Koordinator arbeiten.',
        'Richte in Agent Teams je einen Agenten für Leitung, API, Oberfläche und Review ein. Lass die Teamleitung den Auftrag auf Aufgabenkarten verteilen. Die UI-Aufgabe soll erst beginnen, wenn das Antwortformat feststeht. Verfolge die Karten und prüfe den jeweiligen Diff vor der Freigabe.',
        'Nutze für den Vergleich ein temporäres Test-Repository. Achte darauf, wie die Zuständigkeiten dokumentiert werden, wo Mitglieder um Hilfe bitten und wie leicht du die Nachweise für eine erledigte Aufgabe findest.',
      ],
      link: { label: 'Beispiele für Teamaufträge', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Welcher Ablauf passt zu deinem Projekt?',
      paragraphs: [
        'Grok Build eignet sich für Teams, die in ihrer gewohnten Entwicklungsumgebung ein gemeinsames Projekt mit Cloud-Ausführung und geteiltem Projektkontext nutzen möchten. Prüfe, ob dein Tarif Projects umfasst und dein Repository auf Cloud Agents läuft.',
        'Agent Teams eignet sich, wenn du über mehrere Laufzeitumgebungen hinweg Teams, Zuständigkeiten und Abhängigkeiten klar festlegen möchtest. Betrifft eine Aufgabe mehrere Bereiche, kannst du auch die Abstimmung und das Review über Teamgrenzen hinweg verfolgen.',
      ],
    },
  ],
  faq: [
    {
      question: 'Heißt Cursor jetzt Grok Build?',
      answer:
        'Ja. Laut offizieller Ankündigung wurde Cursor zur Desktop-App von Grok Build. Die IDE, bestehende Agentensitzungen und Modelle anderer Anbieter bleiben erhalten. Grok Build lässt sich auch im Web und im Terminal nutzen.',
    },
    {
      question: 'Können in Grok Build mehrere Agenten am selben Projekt arbeiten?',
      answer:
        'Ja. Ein Projektkoordinator kann Agenten parallel einsetzen. Eingeladene Personen erhalten im gemeinsamen Projekt eigene Koordinatoren. Die offizielle Dokumentation führt Projects als Funktion von Cloud Agents auf.',
    },
    {
      question: 'Sind Grok und Grok Build dasselbe?',
      answer:
        'Grok bezeichnet auch eine Modellfamilie. Grok Build ist eine Entwicklungsumgebung mit eigener Agentensteuerung, eigenem Arbeitsbereich und einer Auswahl unterstützter Modelle. Wenn du in einem anderen Werkzeug ein Grok-Modell auswählst, erhältst du damit keinen Zugriff auf Projects oder Cloud Agents.',
    },
  ],
  docs: [
    { label: 'Ein Team in Agent Teams erstellen', doc: 'guide/create-team' },
    { label: 'Aufgaben starten und verfolgen', doc: 'guide/run-and-monitor-work' },
    { label: 'Änderungen prüfen und freigeben', doc: 'guide/review-and-approve' },
  ],
};
