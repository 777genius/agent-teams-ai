import type { GuideContent } from '../../guidePages';

export const paperclip: GuideContent = {
  title: 'KI-Agenten orchestrieren mit Agent Teams oder Paperclip',
  description: 'Vergleiche Paperclip und Agent Teams bei Zielverfolgung, Zeitplanung, Budgetkontrolle, Zusammenarbeit in Echtzeit und Code-Reviews einzelner Aufgaben.',
  heading: 'Agent Teams oder Paperclip?',
  intro: [
    'Mit Paperclip verwaltet eine Organisation zentral ihre Ziele, Agenten, zugewiesenen Vorgänge und Ausgaben. In Agent Teams haben Teamleitung und Mitglieder einen gemeinsamen Arbeitsbereich, in dem sie während des Projekts Aufgaben verteilen, Nachrichten austauschen und Änderungen prüfen.',
    'Beide Werkzeuge unterstützen die Delegation an Agenten. Der größte Unterschied liegt darin, was du im Alltag steuerst. Bei Paperclip steht die laufende Arbeit in der gesamten Organisation im Mittelpunkt. In Agent Teams verfolgst du vor allem die Übergaben und prüfst die Ergebnisse, während das Team arbeitet.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Kanban-Board mit Teamnachrichten und Aufgaben der Agenten',
  sections: [
    {
      heading: 'Wie die Arbeit organisiert ist',
      table: {
        head: ['Frage', 'Paperclip', 'Agent Teams'],
        rows: [
          ['Was strukturiert die Arbeit?', 'Unternehmensziele, Projekte, Rollen im Organigramm und zugewiesene Vorgänge.', 'Teamziele, namentlich festgelegte Teamleitung und Mitglieder sowie verknüpfte Aufgaben auf einem gemeinsamen Board.'],
          ['Wann wird ein Agent aktiv?', 'Heartbeats können einen Agenten nach Zeitplan, bei einer Zuweisung oder nach einer Rückfrage aktivieren.', 'Die Teamleitung delegiert während des Einsatzes Aufgaben. Die Mitglieder aktualisieren den Aufgabenstatus und geben Nachrichten weiter.'],
          ['Wie kontrollierst du die Kosten?', 'Lege Budgets für Unternehmen, Agenten oder Projekte fest. Erreichen die gemeldeten Ausgaben einen Schwellenwert, können Warnungen oder Pausen ausgelöst werden.', 'Prüfe Tokenverbrauch und Kosten, sofern die Laufzeitumgebung sie meldet. Nutze die für deinen Arbeitsablauf verfügbaren Budgeteinstellungen.'],
          ['Wie prüfst du die Arbeit?', 'Diskussionen zu Vorgängen, Arbeitsergebnisse und konfigurierte Freigabestufen dokumentieren den Ablauf.', 'Prüfe Änderungen direkt in der Aufgabe. Du kannst einzelne Blöcke im Diff annehmen, ablehnen oder kommentieren.'],
        ],
      },
      sources: [
        { label: 'Organisation, Aufgaben und Heartbeats in Paperclip', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Kosten und Budgetkontrolle in Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Freigaben in Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Code-Review in Agent Teams', doc: 'guide/code-review' },
    },
    {
      heading: 'Welche Arbeit möchtest du im Blick behalten?',
      paragraphs: [
        'Für wöchentliche Wartungsaufgaben kannst du in Paperclip dauerhafte Rollen zuweisen, Agenten bei neuen Aufträgen aktivieren, die gemeldeten Ausgaben prüfen und für sensible Änderungen eine Freigabe verlangen.',
        'Probiere für einen Nachmittag Fehlersuche Agent Teams in einem kleinen Test-Repository aus. Lass einen Agenten den Fehler reproduzieren, einen zweiten die Korrektur umsetzen und einen dritten sie unabhängig prüfen. Verfolge die Übergabe auf dem Board und prüfe den Diff, sobald er vorliegt.',
        'Nutze für einen fairen Vergleich denselben Ausgangscode und möglichst dasselbe Modell. Halte fest, wann du eingreifen musstest, wo die Prüfergebnisse dokumentiert wurden und ob du den Ablauf später nachvollziehen kannst.',
      ],
      example: 'Verhindere, dass doppelt eingehende Anfragen doppelte Datensätze erzeugen. Beginne mit einem fehlschlagenden Test, beauftrage einen Agenten mit der Umsetzung und lass einen Reviewer sowohl Wiederholungsversuche als auch den normalen Erfolgsfall prüfen. Überlasse das Deployment einem Menschen.',
      link: { label: 'Aufgaben in Agent Teams starten und verfolgen', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: 'Was ist ein Heartbeat in Paperclip?',
      answer: 'Ein Heartbeat ist ein Agentenlauf, den ein Zeitplan, eine Aufgabenzuweisung oder ein anderes unterstütztes Ereignis auslöst. Damit übergibt Paperclip dem Agenten die Aufgabe und den benötigten Kontext.',
    },
    {
      question: 'Unterstützen beide Werkzeuge mehrere Laufzeitumgebungen für Agenten?',
      answer: 'Ja. Paperclip nutzt Adapter. In Agent Teams kannst du für jedes Mitglied eine konfigurierte Laufzeitumgebung und ein Modell auswählen. Prüfe bei beiden Werkzeugen, ob die benötigten Integrationen und Anmeldeverfahren verfügbar sind.',
    },
  ],
  docs: [
    { label: 'Ein Team erstellen', doc: 'guide/create-team' },
    { label: 'Anbieter und Laufzeitumgebungen vergleichen', doc: 'reference/providers-runtimes' },
    { label: 'Ergebnisse prüfen und freigeben', doc: 'guide/review-and-approve' },
  ],
};
