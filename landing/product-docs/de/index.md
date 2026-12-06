---
title: "Führen Sie KI-Agententeams zu einem gemeinsamen Ziel"
description: "Legen Sie Ziel, Rollen und Kommunikationsregeln fest. KI-Agenten koordinieren Aufgaben und Übergaben zwischen Teams in einer kostenlosen lokalen Desktop-App."
lang: de-DE
layout: home
hero:
  name: Agent Teams Dokumentation
  text: "Führen Sie KI-Agententeams zu einem gemeinsamen Ziel"
  tagline: "Bestimmen Sie Ziel, Rollen und Kommunikationsregeln. Lassen Sie Agenten die Arbeit und Übergaben zwischen Teams koordinieren und den Lead über Meilensteine, Hindernisse und Entscheidungen berichten."
  actions:
    - theme: brand
      text: Schnellstart
      link: /de/guide/quickstart
    - theme: alt
      text: Installieren
      link: /de/guide/installation
    - theme: alt
      text: Konzepte
      link: /de/reference/concepts
features:
  - icon: '01'
    title: "Ziel und Rollen festlegen"
    details: "Geben Sie dem Lead ein Ziel, Grenzen und klare Zuständigkeiten für jedes Teammitglied."
    link: /de/guide/create-team
    linkText: "Team erstellen"
  - icon: '02'
    title: "Kommunikation vereinbaren"
    details: "Agenten koordinieren sich über Nachrichten, Aufgabenkommentare und klare Übergaben."
    link: /de/guide/agent-workflow
    linkText: "Koordination verstehen"
  - icon: '03'
    title: "Teamübergreifend zusammenarbeiten"
    details: "Fragen Sie das API-Team vor der Umsetzung nach dem Exportformat und teilen Sie anschließend die Implementierung und Testergebnisse."
    link: /de/guide/agent-workflow#teamübergreifende-kommunikation
    linkText: "Teamübergreifende Kommunikation"
  - icon: '04'
    title: "Gezielte Berichte anfordern"
    details: "Weisen Sie den Lead an, Meilensteine, Hindernisse und offene Entscheidungen zu melden."
    link: /de/guide/team-brief-examples
    linkText: "Briefing schreiben"
  - icon: '05'
    title: "Fortschritt im Blick behalten"
    details: "Verfolgen Sie Zuständigkeiten, Abhängigkeiten und Status. Abschluss und Freigabe bleiben getrennt."
    link: /de/guide/agent-workflow
    linkText: "Arbeit verfolgen"
  - icon: '06'
    title: "Runtimes auswählen"
    details: "Konfigurieren Sie Claude, Codex, OpenCode oder Workflows mit mehreren Modellen."
    link: /de/guide/runtime-setup
    linkText: "Runtimes konfigurieren"
---

<InstallBlock label="Kopieren" copied-label="Kopiert" />

## Hier starten

Wählen Sie ein Projekt, erstellen Sie ein Team und geben Sie dem Lead ein Ziel, klare Zuständigkeiten und Kommunikationsregeln. Die folgenden Anleitungen führen vom ersten Start zur Zusammenarbeit zwischen Teams.

<DocsCardGrid />

## Geben Sie dem Team ein klares Briefing

Beispiel für einen Lead, UI-Entwickler und Tester, die mit dem Team orders-api zusammenarbeiten:

```text
Ziel: Gefilterte Bestellungen als CSV exportieren. Bestehende Filter müssen weiter funktionieren.
Rollen: Der Lead koordiniert. Der UI-Entwickler ergänzt den Export. Der Tester prüft leere Ergebnisse und Downloadfehler.
Kommunikation: Fragt das Team orders-api nach Export-Endpunkt, CSV-Format und Fehlerfällen. Stimmt den Vertrag vor der Umsetzung ab und übergebt anschließend die Testergebnisse.
Berichte: Melde mir nur Meilensteine, Hindernisse und Entscheidungen, die ich treffen muss. Nenne zum Abschluss das Ergebnis, durchgeführte Prüfungen und verbleibende Einschränkungen.
```

Auf dem Board sehen Sie Zuständigkeiten, Abhängigkeiten und Aufgabenstatus. Prüfen Sie vor der Freigabe, ob das Ergebnis das Ziel erfüllt. Bei Bedarf können Sie Codeänderungen im Detail ansehen.

## Nächste Schritte nach dem Start

Nachdem Sie Ihr erstes Team erstellt haben, erkunden Sie diese Anleitungen, um weiterzukommen:

- **Team-Briefing-Beispiele** - lernen Sie Prompt-Muster anhand realer Briefings: [Beispiele ansehen](/de/guide/team-brief-examples)
- **Agent-Workflow** - verstehen Sie, wie Agenten ihre Arbeit über das Aufgaben-Board koordinieren: [Workflow verstehen](/de/guide/agent-workflow)
- **Runtime-Einrichtung** - konfigurieren Sie Claude-, Codex-, OpenCode- oder Multimodell-Anbieter: [Runtimes konfigurieren](/de/guide/runtime-setup)
- **Code-Review** - prüfen Sie bei Bedarf Diffs, behalten Sie Änderungen bei oder machen Sie sie rückgängig und geben Sie Feedback: [Änderungen überprüfen](/de/guide/code-review)
- **Fehlerbehebung** - diagnostizieren Sie hängende Starts, fehlende Teamkollegen und fehlgeschlagene Aufgaben: [Fehler beheben](/de/guide/troubleshooting)
- **Git- und Worktree-Strategie** - nutzen Sie Worktree-Isolation, wenn mehrere Teamkollegen parallel dasselbe Repository bearbeiten: [Mehr über Worktrees erfahren](/de/guide/git-worktree-strategy)
- **Versionshinweise** - sehen Sie, was in jeder Version neu ist: [Releases ansehen](/de/reference/release-notes)

## Referenz

Nutzen Sie die Referenzseiten, wenn Sie exakte Terminologie, das Anbieterverhalten, die Architektur für Mitwirkende oder Datenschutzgrenzen benötigen.

<DocsCardGrid type="reference" />

## Produktvorschau

<ZoomImage src="/screenshots/product-preview.png" alt="Agent Teams Kanban-Board" caption="Zuständigkeiten, Fortschritt und Teamkoordination bleiben in einem Arbeitsbereich sichtbar." />
