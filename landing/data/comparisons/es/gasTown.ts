import type { GuideContent } from '../../guidePages';

export const gasTown: GuideContent = {
  title: 'Agent Teams vs. Gas Town para equipos de programación con IA',
  description: 'Compara Agent Teams, Gas Town y el paquete Gastown para Gas City en delegación de tareas, continuidad del trabajo, aislamiento con Git y revisión de código.',
  heading: 'Agent Teams frente a Gas Town',
  intro: [
    'Ambas herramientas te permiten dar un objetivo a un coordinador y seguir el trabajo que delega en agentes de programación. Gas Town organiza el trabajo en repositorios llamados rigs, incidencias llamadas beads y grupos de incidencias llamados convoys. En Agent Teams, un coordinador y varios agentes identificados por su nombre trabajan en tiempo real desde un tablero de tareas compartido.',
    '¿Vas a configurar Gas Town desde cero? Sus responsables recomiendan el paquete Gastown para Gas City. Conserva las funciones habituales de los agentes y añade opciones de ejecución. Según su README, las novedades, correcciones y versiones llegan primero a Gas City.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tablero kanban con mensajes del equipo y tareas de los agentes',
  sections: [
    {
      heading: 'Delegación, seguimiento y revisión del trabajo',
      table: {
        head: ['Pregunta', 'Gas Town', 'Agent Teams'],
        rows: [
          ['¿Quién divide el trabajo?', 'El Mayor coordina el trabajo entre los rigs. Un convoy agrupa beads relacionadas para seguir su progreso en conjunto.', 'El coordinador convierte el objetivo en tareas, las asigna y organiza el trabajo mediante actualizaciones de las tareas y mensajes directos.'],
          ['¿Dónde se trabaja en paralelo?', 'Los Polecats usan árboles de trabajo de Git. Gas Town registra el avance para que los agentes puedan retomar el trabajo tras un reinicio.', 'Los miembros pueden compartir una copia del repositorio. Los agentes de OpenCode también pueden usar árboles de trabajo de Git independientes.'],
          ['¿Cómo se integran los cambios?', 'La función Refinery gestiona la cola de integración de cada rig.', 'Examina los cambios de la tarea en la aplicación, revisa cada bloque y decide cuáles pueden pasar a la siguiente fase.'],
          ['¿Qué hay que configurar?', 'La documentación de Gas Town como herramienta independiente describe el uso de Git, Dolt y tmux en el flujo habitual. Gas City ofrece más opciones de ejecución.', 'Crea un equipo en la aplicación y conecta los entornos y modelos que quieras asignar a cada agente.'],
        ],
      },
      sources: [
        { label: 'Funciones, configuración y convoys de Gas Town', href: 'https://github.com/gastownhall/gastown#readme' },
        { label: 'Guía de migración a Gas City para usuarios de Gas Town', href: 'https://docs.gascity.com/getting-started/coming-from-gastown' },
      ],
      link: { label: 'Opciones de árboles de trabajo de Git en Agent Teams', doc: 'guide/git-worktree-strategy' },
    },
    {
      heading: 'Prueba el mismo cambio con cada coordinador',
      paragraphs: [
        'Usa un repositorio Git de prueba con un analizador sintáctico y unas pocas pruebas. Pide a cada coordinador que reparta la corrección del analizador y la prueba de regresión en tareas con responsables definidos. Comprueba si el desarrollador puede pasar al revisor la entrada que provoca el fallo sin que tengas que copiarla entre sesiones.',
        'En Gas Town, examina las beads del convoy y sigue la integración en el rig. En Agent Teams, abre el tablero, comprueba quién se ocupa de cada tarea y contrasta los cambios con el encargo original. Al terminar, compara lo fácil que resulta identificar al responsable, la prueba que fallaba y los cambios listos para integrar.',
      ],
      example: 'Corrige el analizador para que conserve las comas dentro de los campos entre comillas. Asigna la implementación a un agente y la prueba de regresión a otro. Pásale la entrada exacta que provoca el fallo, registra el resultado satisfactorio de la prueba y conserva el resto del comportamiento del analizador.',
      link: { label: 'Cómo revisar tareas en Agent Teams', doc: 'guide/code-review' },
    },
  ],
  faq: [
    {
      question: '¿Son lo mismo Gas Town y Gas City?',
      answer: 'Gas Town es la herramienta original. Gas City es una plataforma independiente que ofrece el paquete Gastown con las funciones y los flujos de trabajo habituales. Los responsables de Gas Town recomiendan ese paquete para las instalaciones nuevas.',
    },
    {
      question: '¿Puedo asignar un modelo o un entorno distinto a cada agente en Agent Teams?',
      answer: 'Sí. Puedes configurar distintos entornos y modelos para cada miembro. Las opciones disponibles dependen del entorno y de la conexión con el proveedor.',
    },
  ],
  docs: [
    { label: 'Crear un equipo de agentes', doc: 'guide/create-team' },
    { label: 'Ejemplos de instrucciones para el equipo', doc: 'guide/team-brief-examples' },
    { label: 'Proveedores y entornos de ejecución', doc: 'reference/providers-runtimes' },
  ],
};
