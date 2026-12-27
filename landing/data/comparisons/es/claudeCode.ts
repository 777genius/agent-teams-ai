import type { GuideContent } from '../../guidePages';

export const claudeCode: GuideContent = {
  title: 'Equipos de agentes de Claude Code frente a Agent Teams',
  description:
    'Compara los equipos nativos de Claude Code con la interfaz gráfica de Agent Teams. Descubre cómo gestionar sesiones, elegir modelos, compartir tareas y revisar cambios.',
  heading: 'Equipos de agentes de Claude Code frente a la aplicación de escritorio Agent Teams',
  intro: [
    'Claude Code incluye una función experimental de Anthropic para trabajar en equipo. Agent Teams es una aplicación de escritorio independiente que permite combinar Claude Code, Codex y OpenCode. En ambos casos, el coordinador y los demás agentes comparten una lista de tareas y pueden intercambiar mensajes.',
    'Si ya usas Claude Code en la terminal y necesitas dos agentes para investigar un error, empieza por ahí. Si quieres asignar la corrección a Codex y revisar los cambios en la tarjeta de la tarea, prueba la aplicación de escritorio.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Selección de proveedores y modelos de IA para cada agente del equipo',
  sections: [
    {
      heading: '¿Qué cambia al elegir la interfaz gráfica?',
      table: {
        head: ['Acción', 'Equipos nativos de Claude Code', 'Aplicación de escritorio Agent Teams'],
        rows: [
          ['Iniciar un equipo', 'Activa la función experimental y pide a Claude que forme un equipo en una sesión interactiva.', 'Abre un proyecto, crea un equipo, elige al coordinador y configura los demás agentes antes de empezar.'],
          ['Elegir modelos', 'Al describir el equipo, indica qué modelo de Claude debe usar cada agente.', 'Selecciona un entorno de ejecución y un modelo por agente. Un coordinador con Claude Code puede trabajar con un revisor que use Codex.'],
          ['Seguir una conversación', 'Selecciona a un agente en el panel de la terminal o divide la vista en paneles si tu terminal lo permite.', 'Lee los comentarios de la tarea, escribe directamente a un miembro o inicia un chat de grupo.'],
          ['Comprobar el resultado', 'Pide a los revisores que contrasten sus hallazgos y al coordinador que los resuma. Puedes exigir comprobaciones al completar una tarea mediante hooks.', 'Consulta el registro de ejecución y revisa los cambios de la tarea. Deja comentarios o decide qué bloques de código conservar.'],
        ],
      },
      sources: [
        { label: 'Documentación de Anthropic sobre los equipos de agentes de Claude Code', href: 'https://code.claude.com/docs/en/agent-teams' },
      ],
      link: { label: 'Entornos de ejecución y modelos de Agent Teams', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Prueba los equipos de Claude Code en una investigación de solo lectura',
      paragraphs: [
        'Según Anthropic, puedes activar los equipos con CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1. Inicia una sesión interactiva de Claude Code con ese ajuste y describe las funciones de cada agente. El modo integrado funciona en una sola terminal y te permite probar el flujo antes de configurar los paneles.',
        'Si un error tiene dos causas posibles, pide a cada investigador que cuestione la hipótesis del otro. Para cada hipótesis, solicita una referencia al archivo y una observación que la refutaría.',
      ],
      example:
        'Crea un equipo para investigar por qué desaparece un filtro guardado al recargar la página. Un agente debe rastrear cómo guarda la aplicación los ajustes y otro cómo los recupera la página. Trabajad en modo de solo lectura, compartid los hallazgos y proponed una prueba que permita distinguir entre las dos causas.',
      sources: [
        { label: 'Cómo activar los equipos nativos', href: 'https://code.claude.com/docs/en/agent-teams#enable-agent-teams' },
        { label: 'Modos de visualización en la terminal', href: 'https://code.claude.com/docs/en/agent-teams#choose-a-display-mode' },
      ],
    },
    {
      heading: 'Prueba la aplicación de escritorio para implementar y revisar cambios',
      list: {
        ordered: true,
        items: [
          'Abre un proyecto Git de prueba. Conecta los entornos que quieras usar y comprueba el acceso de cada agente a su modelo.',
          'Elige un coordinador con Claude Code, un desarrollador y un revisor. Si quieres que un segundo modelo evalúe el cambio, usa otro entorno para el revisor.',
          'Pide al coordinador que anote en una tarjeta la prueba del filtro que falla y el resultado esperado. Asigna los archivos en exclusiva al desarrollador.',
          'Pide al revisor que ejecute la prueba tras la corrección. Antes de aprobar la tarea, abre la tarjeta y contrasta el resultado comunicado con los cambios reales.',
        ],
      },
      link: { label: 'Revisar una tarea en la aplicación de escritorio', doc: 'guide/review-and-approve' },
    },
    {
      heading: 'Cuándo basta con una sesión',
      paragraphs: [
        'Para una errata o un cambio evidente de una sola línea, dar instrucciones a varios agentes puede llevar más tiempo que revisar la corrección por tu cuenta. Además, cada agente activo consume recursos del modelo. Empieza con una sesión de Claude Code o con el modo individual de la aplicación y añade un revisor cuando tengas una duda concreta.',
      ],
    },
  ],
  faq: [
    {
      question: '¿Es Agent Teams una interfaz gráfica oficial de Anthropic para Claude Code?',
      answer:
        'No. Es una aplicación independiente de código abierto con su propio sistema de configuración de equipos, tablero de tareas e interfaz de revisión. Claude Code es uno de los entornos que puedes conectar.',
    },
    {
      question: '¿Necesito tmux para usar los equipos nativos de Claude Code?',
      answer:
        'No. Puedes seleccionar agentes en la terminal principal. Para trabajar con paneles separados, Anthropic documenta las opciones de tmux e iTerm2.',
    },
    {
      question: '¿Puedo seguir usando mi sesión de Claude Code en la aplicación de escritorio?',
      answer:
        'Sí. Puedes usar Claude Code con una sesión existente o una clave de API. Se mantienen los límites de uso y las tarifas del proveedor. Si un agente usa otro entorno, necesita acceso a través de ese entorno.',
    },
  ],
  docs: [
    { label: 'Configurar Claude Code', doc: 'guide/runtime-setup' },
    { label: 'Crear tu primer equipo', doc: 'guide/create-team' },
    { label: 'Revisar cambios de código', doc: 'guide/code-review' },
  ],
};
