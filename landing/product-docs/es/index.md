---
title: "Dirige equipos de agentes de IA hacia un objetivo común"
description: "Define el objetivo, los roles y la comunicación. Los agentes coordinan tareas y entregas entre equipos desde una aplicación de escritorio local y gratuita."
lang: es-ES
layout: home
hero:
  name: Documentación de Agent Teams
  text: "Dirige equipos de agentes de IA hacia un objetivo común"
  tagline: "Define el objetivo, los roles y las reglas de comunicación. Deja que los agentes coordinen el trabajo y las entregas entre equipos, y pide al líder que informe de hitos, bloqueos y decisiones."
  actions:
    - theme: brand
      text: Inicio rápido
      link: /es/guide/quickstart
    - theme: alt
      text: Instalar
      link: /es/guide/installation
    - theme: alt
      text: Conceptos
      link: /es/reference/concepts
features:
  - icon: '01'
    title: "Define el objetivo y los roles"
    details: "Da al líder un objetivo, límites y responsabilidades claras para cada integrante."
    link: /es/guide/create-team
    linkText: "Crear un equipo"
  - icon: '02'
    title: "Acuerda cómo comunicarse"
    details: "Los agentes se coordinan mediante mensajes, comentarios en tareas y entregas explícitas."
    link: /es/guide/agent-workflow
    linkText: "Entender la coordinación"
  - icon: '03'
    title: "Coordina varios equipos"
    details: "Consulta al equipo de API el formato de exportación antes de implementar y comparte después la implementación y los resultados de las pruebas."
    link: /es/guide/agent-workflow#comunicación-entre-equipos
    linkText: "Comunicación entre equipos"
  - icon: '04'
    title: "Pide informes relevantes"
    details: "Indica al líder que te comunique los hitos, bloqueos y decisiones que requieren tu intervención."
    link: /es/guide/team-brief-examples
    linkText: "Redactar el encargo"
  - icon: '05'
    title: "Sigue el progreso"
    details: "Consulta responsables, dependencias y estados. Finalizar una tarea y aprobarla son pasos distintos."
    link: /es/guide/agent-workflow
    linkText: "Seguir el trabajo"
  - icon: '06'
    title: "Elige los runtimes"
    details: "Configura Claude, Codex, OpenCode o flujos de trabajo con varios modelos."
    link: /es/guide/runtime-setup
    linkText: "Configurar runtimes"
---

<InstallBlock label="Copiar" copied-label="Copiado" />

## Empieza aquí

Elige un proyecto, crea un equipo y comunica al líder el objetivo, las responsabilidades y las reglas de comunicación. Estas guías te llevan desde el primer lanzamiento hasta la coordinación entre equipos.

<DocsCardGrid />

## Dale al equipo un encargo claro

Ejemplo para un líder, un desarrollador de interfaz y un agente de pruebas que colaboran con el equipo orders-api:

```text
Objetivo: exportar los pedidos filtrados a CSV sin alterar los filtros existentes.
Roles: el líder coordina. El desarrollador de interfaz añade la exportación. El agente de pruebas comprueba los resultados vacíos y los errores de descarga.
Comunicación: consultad al equipo orders-api sobre el endpoint, el formato CSV y los posibles errores. Acordad el contrato antes de implementar y compartid después los resultados de las pruebas.
Informes: avísame solo de hitos, bloqueos o decisiones que deba tomar. Al terminar, indica el resultado, las comprobaciones realizadas y las limitaciones pendientes.
```

El tablero muestra responsables, dependencias y estados de las tareas. Antes de aprobar el trabajo, comprueba que el resultado cumple el objetivo. Consulta los cambios de código cuando necesites más detalle.

## Próximos pasos después del lanzamiento

Después de crear tu primer equipo, explora estas guías para ir más allá:

- **Ejemplos de briefing de equipo** - aprende patrones de prompts a partir de briefings del mundo real: [Ver ejemplos](/es/guide/team-brief-examples)
- **Flujo de trabajo de los agentes** - entiende cómo los agentes coordinan a través del tablero de tareas: [Entender el flujo de trabajo](/es/guide/agent-workflow)
- **Configuración del runtime** - configura Claude, Codex, OpenCode o proveedores multimodelo: [Configurar los runtimes](/es/guide/runtime-setup)
- **Revisión de código** - consulta los diffs si lo necesitas, conserva o deshaz cambios y deja comentarios: [Revisar cambios](/es/guide/code-review)
- **Solución de problemas** - diagnostica lanzamientos atascados, compañeros de equipo ausentes y fallos de tareas: [Solución de problemas](/es/guide/troubleshooting)
- **Estrategia de Git y worktree** - usa el aislamiento con worktree cuando varios compañeros de equipo editan el mismo repositorio en paralelo: [Conoce más sobre los worktrees](/es/guide/git-worktree-strategy)
- **Notas de la versión** - consulta las novedades de cada versión: [Ver versiones](/es/reference/release-notes)

## Referencia

Usa las páginas de referencia cuando necesites terminología exacta, el comportamiento de los proveedores, la arquitectura para colaboradores o los límites de privacidad.

<DocsCardGrid type="reference" />

## Vista previa del producto

<ZoomImage src="/screenshots/product-preview.png" alt="Tablero kanban de Agent Teams" caption="Los responsables, el progreso y la coordinación del equipo se ven en un único espacio de trabajo." />
