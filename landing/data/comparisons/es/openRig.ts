import type { GuideContent } from '../../guidePages';

export const openRig: GuideContent = {
  title: 'Agent Teams vs. OpenRig para equipos autónomos de IA',
  description:
    'Compara Agent Teams y OpenRig para programar con agentes autónomos. Conoce los roles en YAML, las misiones persistentes, los tableros, los proveedores y la revisión de código.',
  heading: 'Agent Teams frente a OpenRig para equipos autónomos de programación',
  intro: [
    'Tanto Agent Teams como OpenRig permiten dar un objetivo a un coordinador, delegar el trabajo en especialistas y seguir las entregas. Para elegir, piensa en cómo quieres definir el equipo, retomar el trabajo entre sesiones y examinar el resultado.',
    'OpenRig define los equipos en YAML y registra los objetivos a largo plazo como misiones. Su versión actual incluye Studio, un espacio de trabajo local que se abre en el navegador, y un panel en la terminal. Agent Teams ofrece un tablero compartido por equipo, permite que los miembros se coordinen con otros equipos e integra la revisión de código por tarea en el mismo espacio.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tablero kanban con mensajes del equipo y tareas de los agentes',
  sections: [
    {
      heading: 'Configuración, delegación y revisión',
      table: {
        head: ['Acción', 'OpenRig', 'Agent Teams'],
        rows: [
          ['Definir el equipo', 'Describe las funciones en una configuración YAML llamada rig. El rig inicial incluye un desarrollador y un revisor.', 'Crea un equipo en la aplicación, elige al coordinador y a los demás agentes y selecciona sus entornos y modelos.'],
          ['Asignar modelos según la función', 'El rig inicial usa Claude Code y Codex. Durante la configuración puedes comprobar únicamente el proveedor que piensas usar.', 'Elige un entorno y un modelo por miembro entre las integraciones compatibles, como Claude Code, Codex y OpenCode.'],
          ['Seguir el trabajo', 'La sección Work de Studio muestra el objetivo de la misión, los planes, las entregas y los responsables. Needs you reúne las preguntas y solicitudes de permiso.', 'El tablero compartido muestra responsables, bloqueos y estado de revisión. Los agentes pueden enviar mensajes y compartir enlaces a tareas con otros equipos.'],
          ['Retomar el trabajo', 'La documentación del servicio describe cómo guardar y restaurar el estado del rig. El servicio muestra el resultado de la restauración de cada miembro.', 'Abre el equipo para consultar las tareas, los mensajes y la actividad guardados. Comprueba que los miembros estén listos antes de asignar más trabajo.'],
          ['Examinar el resultado', 'El rig inicial asigna un revisor. Studio vincula las entregas con los archivos y muestra la terminal de cada agente.', 'Abre los cambios de una tarea, examina las diferencias y acepta, rechaza o comenta cada bloque de código.'],
        ],
      },
      sources: [
        { label: 'README de OpenRig v0.8.4 y recorrido por Studio', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
        { label: 'Cómo guarda y restaura OpenRig las instantáneas', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
      ],
      link: { label: 'Ejecutar y supervisar el trabajo en Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
    {
      heading: 'Prueba la misma tarea pequeña en ambas herramientas',
      paragraphs: [
        'Usa un repositorio Git de prueba y haz el mismo encargo a ambas herramientas. Basta con añadir una prueba de regresión pendiente para ver quién se ocupa del trabajo, dónde aparecen las solicitudes de aprobación y cómo comunica el revisor los resultados.',
      ],
      example:
        'Añade una prueba de regresión para un filtro que debe conservarse al recargar la página. Encarga el archivo de prueba a un desarrollador y pide a un revisor que ejecute la prueba por su cuenta. Muéstrame los archivos modificados, el resultado de la prueba y cualquier decisión que deba tomar.',
      list: {
        ordered: true,
        items: [
          'En OpenRig, empieza con el rig de desarrollador y revisor descrito en la documentación. Abre la misión en Studio y consulta Needs you si un miembro espera aprobación.',
          'En Agent Teams, crea un coordinador, un desarrollador y un revisor. Anota el resultado esperado de la prueba en una tarjeta, asígnasela al desarrollador y sigue la revisión en esa misma tarjeta.',
          'En cada herramienta, comprueba si el revisor ejecutó la prueba y si puedes ver el resultado antes de aceptar la tarea.',
        ],
      },
      sources: [
        { label: 'Inicio rápido de OpenRig v0.8.4', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/docs/reference/quickstart.md' },
      ],
      link: { label: 'Revisar y aprobar una tarea en Agent Teams', doc: 'guide/review-and-approve' },
    },
    {
      heading: '¿Qué herramienta encaja con tu equipo?',
      paragraphs: [
        'Elige OpenRig si prefieres definir las funciones en YAML, usar un servicio local y seguir misiones de larga duración desde Studio o una terminal. Elige Agent Teams si buscas un tablero compartido, dependencias explícitas entre tareas y un espacio para leer y aprobar los cambios de código de cada tarea.',
        'Ambas herramientas permiten que un desarrollador pase su trabajo a un revisor. Antes de extender el flujo a varios equipos, compara las pruebas que aporta cada herramienta y los controles que necesitas.',
      ],
    },
  ],
  faq: [
    {
      question: '¿Tiene OpenRig una interfaz gráfica?',
      answer: 'Sí. OpenRig v0.8.4 incluye Studio, una interfaz web que se conecta al servicio local. Studio muestra las misiones, solicitudes de permiso, archivos y terminales de los agentes. El panel de la terminal sigue disponible.',
    },
    {
      question: '¿Puede OpenRig combinar Claude Code y Codex en un equipo?',
      answer: 'Sí. El rig inicial de la documentación de OpenRig usa ambos. Agent Teams también admite distintos entornos y permite elegir uno para cada agente.',
    },
    {
      question: '¿En qué se diferencian las misiones de OpenRig de las tareas de Agent Teams?',
      answer: 'Una misión de OpenRig Studio registra un objetivo continuo, su plan, sus responsables y sus entregas. Una tarea de Agent Teams es una tarjeta del tablero con su propio responsable, estado, dependencias e historial de revisión.',
    },
  ],
  docs: [
    { label: 'Crear un equipo', doc: 'guide/create-team' },
    { label: 'Elegir entornos de ejecución para los agentes', doc: 'reference/providers-runtimes' },
    { label: 'Revisar cambios de código', doc: 'guide/code-review' },
  ],
};
