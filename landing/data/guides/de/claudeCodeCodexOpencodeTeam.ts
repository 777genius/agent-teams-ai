import type { GuideContent } from '../../guidePages';

export const claudeCodeCodexOpencodeTeam: GuideContent = {
  title: 'Claude Code, Codex und OpenCode im Team | Agent Teams',
  description:
    'Kombiniere Claude Code, Codex und OpenCode auf einem Aufgabenboard mit Chat und Code-Review. Wähle für jeden Agenten die Laufzeitumgebung und das Modell.',
  heading: 'Claude Code, Codex und OpenCode in einem Team nutzen',
  intro: [
    'Wer mehrere Coding-Agenten nutzt, überträgt oft Informationen von Hand. Du kopierst einen Plan aus einem Terminal ins nächste und bittest dann einen dritten Agenten, das Ergebnis zu prüfen.',
    'Mit Agent Teams arbeiten die Agenten im selben Team. Jeder nutzt seine eigene Laufzeitumgebung und sein eigenes Modell. Auf Aufgaben, Kommentare und Reviews greifen alle gemeinsam zu.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Auswahl von KI-Anbietern und Modellen für jedes Teammitglied',
  sections: [
    {
      heading: 'Welche Modelle und Zugänge kannst du nutzen?',
      table: {
        head: ['Laufzeitumgebung', 'Modelle', 'Zugang'],
        rows: [
          ['Claude Code', 'Claude-Modelle', 'Anmeldung bei Claude Code oder API-Schlüssel'],
          ['Codex', 'OpenAI-Modelle', 'Anmeldung bei Codex oder API-Schlüssel'],
          [
            'OpenCode',
            'Zahlreiche Anbieter und lokale Modellserver',
            'Kostenloses Modell ohne Anmeldung oder Zugang zu einem unterstützten Anbieter',
          ],
        ],
      },
      paragraphs: [
        'Du brauchst zu Beginn nicht alle drei. Richte zuerst die Umgebung ein, die du bereits nutzt. Prüfe, ob ein kleines Team damit startet, und füge dann eine weitere hinzu.',
      ],
      link: { label: 'Anbieter und Laufzeitumgebungen', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Eine mögliche Rollenverteilung für den Einstieg',
      list: {
        items: [
          'Teamleitung mit Claude Code oder Codex. Überlasse die Koordination dem Anbieter, dem du am meisten vertraust.',
          'Umsetzung mit OpenCode. Damit hast du eine große Auswahl an Modellen für die Entwicklung.',
          'Review mit einem anderen Modell als bei der Umsetzung. Ein zweites Modell kann Fehler entdecken, die das erste häufig übersieht.',
        ],
      },
      paragraphs: [
        'Mit einem einzigen Anbieter ist die Fehlersuche einfacher. Ein gemeinsames Anfragelimit kann aber das ganze Team ausbremsen. Mehrere Anbieter verteilen dieses Risiko, erfordern jedoch etwas mehr Aufwand bei der Einrichtung. Für den Einstieg eignet sich diese Aufteilung.',
      ],
    },
    {
      heading: 'Ein gemischtes Team einrichten',
      list: {
        ordered: true,
        items: [
          'Installiere die App. Sie erkennt bereits installiertes Claude Code, Codex und OpenCode und führt dich bei Bedarf durch die Einrichtung.',
          'Prüfe, ob du bei allen gewünschten Anbietern angemeldet bist und das jeweilige Modell in der Auswahlliste findest.',
          'Erstelle ein Team und wähle für jedes Mitglied einen Anbieter und ein Modell.',
          'Teste jede Laufzeitumgebung zunächst mit einer kleinen Aufgabe. So kannst du Probleme bei der Einrichtung von fachlichen Schwierigkeiten unterscheiden.',
          'Starte das gesamte Team und gib der Teamleitung deinen Auftrag.',
        ],
      },
      link: { label: 'Laufzeitumgebungen Schritt für Schritt einrichten', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'So arbeiten die Agenten zusammen',
      paragraphs: [
        'Die Teamleitung kann mit Claude Code eine Aufgabe an einen OpenCode-Agenten vergeben. Ein Agent mit Codex kann das Ergebnis kommentieren. Alle arbeiten auf demselben Board und können sich gegenseitig Nachrichten schicken.',
        'Öffne eine Aufgabe, um zu sehen, wer sie bearbeitet hat. Dort findest du auch Kommentare, Protokolle und Codeänderungen. Gib das Ergebnis frei oder fordere eine Korrektur an.',
        'So könnte ein Auftrag für ein gemischtes Team aussehen.',
      ],
      example:
        'Teamleitung, teile die Überarbeitung der Einstellungsseite in kleine Aufgaben auf. Entwicklung, bearbeite sie nacheinander und dokumentiere bei jeder Aufgabe das Testergebnis. Review, vergleiche jeden Diff mit dem Auftrag und gib Änderungen zurück, die darüber hinausgehen.',
      link: { label: 'Arbeitsablauf der Agenten', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Auf welche Unterschiede solltest du achten?',
      list: {
        items: [
          'Der Funktionsumfang variiert. Manche Laufzeitumgebungen liefern ausführlichere Protokolle und Gesprächsverläufe als andere.',
          'Anfragelimits, Modellzugang und Abrechnung regelt weiterhin der jeweilige Anbieter.',
          'Modellnamen werden unverändert an die Laufzeitumgebung übergeben. Wird ein Name abgelehnt, prüfe ihn zuerst dort.',
          'Arbeiten mehrere Agenten im selben Arbeitsverzeichnis, können Konflikte entstehen. OpenCode-Agenten können dafür getrennte Git-Worktrees nutzen.',
        ],
      },
      link: { label: 'Git und Worktrees einsetzen', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: 'Brauche ich drei Abos?',
      answer:
        'Nein. Du kannst ohne Anmeldung oder API-Schlüssel mit dem kostenlosen Modell von OpenCode starten oder deinen bestehenden Zugang bei einem Anbieter nutzen.',
    },
    {
      question: 'Kann ich das Modell eines Agenten später wechseln?',
      answer:
        'Ja. Anbieter und Modell lassen sich für jedes Teammitglied einzeln einstellen. Probiere nach einem Wechsel zuerst eine kleine Aufgabe aus, bevor du größere Aufträge vergibst.',
    },
    {
      question: 'Kann ich auch lokale Modelle nutzen?',
      answer:
        'Ja. Über OpenCode kannst du Ollama, LM Studio, llama.cpp und weitere OpenAI-kompatible Server anbinden. Das Modell muss Werkzeugaufrufe unterstützen. Die App prüft das vor dem Start.',
    },
  ],
  docs: [
    { label: 'Schnellstart', doc: 'guide/quickstart' },
    { label: 'Ein Team erstellen', doc: 'guide/create-team' },
    { label: 'Code-Review', doc: 'guide/code-review' },
    { label: 'Häufige Fragen', doc: 'reference/faq' },
  ],
};
