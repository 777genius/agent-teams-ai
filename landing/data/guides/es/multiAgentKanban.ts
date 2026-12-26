import type { GuideContent } from '../../guidePages';

export const multiAgentKanban: GuideContent = {
  title: 'Tablero kanban para agentes de programación | Agent Teams',
  description:
    'Los agentes de programación crean y actualizan tareas en un tablero kanban donde puedes comentar y revisar su trabajo. Aplicación gratuita para macOS, Windows y Linux.',
  heading: 'Un tablero kanban para coordinar varios agentes de programación',
  intro: [
    'Cuando varios agentes programan a la vez, cuesta seguirles el ritmo leyendo el historial del chat. En un tablero puedes ver de un vistazo qué tareas están en curso, quién se ocupa de cada una, cuáles están bloqueadas y cuáles esperan tu revisión.',
    'En Agent Teams, el coordinador convierte tu objetivo en tareas y los agentes las actualizan en el tablero a medida que avanzan. Puedes intervenir en cualquier tarjeta.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tablero kanban con mensajes del equipo y tareas de los agentes',
  sections: [
    {
      heading: 'Qué indica cada columna',
      table: {
        head: ['Columna', 'Significado', 'Qué hacer'],
        rows: [
          [
            'Pendiente (Todo)',
            'La tarea se ha creado y aún nadie trabaja en ella.',
            'Comprueba que esté bien definida.',
          ],
          [
            'En curso (In Progress)',
            'Un agente trabaja en la tarea.',
            'Sigue las novedades y evita duplicar el trabajo.',
          ],
          ['En revisión (Review)', 'Hay que revisar el trabajo.', 'Abre la tarea y lee los cambios.'],
          [
            'Terminada (Done)',
            'El responsable ha indicado que ha terminado.',
            'Comprueba el estado de la revisión antes de dar por bueno el resultado.',
          ],
          ['Aprobada (Approved)', 'La tarea ha superado la revisión.', 'Puedes darla por concluida.'],
        ],
      },
      paragraphs: [
        'Las columnas Done y Approved distinguen dos momentos. Primero el agente indica que ha terminado y después alguien comprueba el resultado.',
      ],
      link: { label: 'Ejecutar y supervisar el trabajo', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Qué contiene una tarjeta',
      paragraphs: [
        'Cada tarea conserva su descripción, responsable, comentarios, adjuntos, dependencias e historial de cambios de estado. Sus registros muestran las llamadas a herramientas y los mensajes de ese encargo. Así puedes averiguar por qué cambió un archivo sin buscar en toda la sesión.',
        'Cuando la aplicación detecta cambios de código asociados a una tarea, puedes ver las diferencias en la propia tarjeta. Acepta los bloques correctos, rechaza el resto y pide una corrección.',
      ],
      link: { label: 'Revisión de código por tarea', doc: 'guide/code-review' },
    },
    {
      heading: 'Cómo dirigir el trabajo desde el tablero',
      list: {
        items: [
          'Usa las acciones rápidas de la tarjeta para iniciar o completar la tarea, o solicitar una revisión.',
          'Reasigna tareas si un agente está libre y otro tiene demasiado trabajo.',
          'Vincula dos tareas para que una espere a que termine la otra.',
          'Deja un comentario en la tarea en lugar de enviar un mensaje directo. Así la nota se quedará junto al trabajo.',
          'Crea una tarea o descríbesela al coordinador y adjunta una captura de pantalla.',
          'Arrastra y suelta las tareas relacionadas para agruparlas en carpetas.',
        ],
      },
    },
    {
      heading: 'Cómo mantener el tablero al día',
      paragraphs: [
        'La utilidad del tablero depende de la calidad de las tareas. Procura que sean pequeñas, concretas y fáciles de revisar, y que indiquen cómo verificar el resultado. Si el coordinador crea tarjetas demasiado generales, pídele que las divida.',
      ],
      example:
        'Crea tareas separadas para el cambio de la API, el formulario y las pruebas. Cada una debe poder revisarse por separado. Antes de marcarla como terminada, publica el comando de prueba y el resultado.',
    },
    {
      heading: 'Cuando los agentes trabajan en paralelo',
      paragraphs: [
        'Las tareas independientes pueden avanzar a la vez. Si dos agentes editan los mismos archivos, pueden surgir conflictos. Delimita el alcance de cada tarea, añade dependencias cuando importe el orden o asigna árboles de trabajo de Git independientes a los agentes de OpenCode. Si las tareas se acumulan en la columna Review más rápido de lo que puedes revisarlas, pausa el equipo. Añadir agentes en ese momento no ayudará.',
      ],
      link: { label: 'Estrategia de Git y árboles de trabajo', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: '¿Tengo que mover las tarjetas a mano?',
      answer:
        'No. Los agentes actualizan el estado de sus tareas con las herramientas del tablero mientras trabajan. Tú también puedes cambiar el estado de una tarea, su responsable y el estado de la revisión desde el tablero.',
    },
    {
      question: '¿Puedo usar el tablero con un solo agente?',
      answer:
        'Sí. El modo individual crea un equipo de un solo miembro. El agente crea sus propias tareas y muestra el progreso en el mismo tablero.',
    },
    {
      question: '¿Dónde se guardan los datos del tablero?',
      answer:
        'En tu ordenador. Los archivos de las tareas y los datos del equipo se guardan en carpetas locales. Agent Teams no los almacena en un servidor propio.',
    },
  ],
  docs: [
    { label: 'Flujo de trabajo de los agentes', doc: 'guide/agent-workflow' },
    { label: 'Revisar y aprobar', doc: 'guide/review-and-approve' },
    { label: 'Conceptos y vocabulario', doc: 'reference/concepts' },
    { label: 'Inicio rápido', doc: 'guide/quickstart' },
  ],
};
