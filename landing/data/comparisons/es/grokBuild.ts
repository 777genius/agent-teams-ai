import type { GuideContent } from '../../guidePages';

export const grokBuild: GuideContent = {
  title: 'Agent Teams vs. Grok Build (antes Cursor)',
  description:
    'Compara Agent Teams y Grok Build para equipos autónomos de programación. Descubre cómo compartir proyectos, elegir modelos, trabajar en la nube y revisar código.',
  heading: 'Agent Teams frente a Grok Build (antes Cursor)',
  intro: [
    'Grok Build reúne la antigua aplicación de programación Cursor y la interfaz de terminal de Grok Build en un solo producto. La función Projects permite compartir planes, tareas y contexto mientras los coordinadores delegan la programación en agentes en la nube.',
    'Agent Teams agrupa los agentes en equipos con un coordinador, funciones definidas y un tablero de tareas compartido. Puedes elegir un entorno y un modelo por agente, repartir el trabajo entre equipos y revisar los cambios en la tarea que los originó.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tablero kanban de Agent Teams con las tareas y su estado',
  sections: [
    {
      heading: 'Cómo organiza cada producto el trabajo autónomo',
      table: {
        head: ['Acción', 'Grok Build', 'Agent Teams'],
        rows: [
          ['Dar instrucciones al coordinador', 'Describe una función o migración al coordinador del proyecto. Este planifica el trabajo y lo delega en los agentes.', 'Indica al coordinador el resultado esperado, define las funciones de los agentes y deja que el equipo divida el trabajo en tareas.'],
          ['Repartir el trabajo entre colaboradores', 'Cada persona tiene su propio coordinador en el proyecto compartido. Los coordinadores pueden enviarse mensajes y los miembros comparten el contexto y los planes del proyecto.', 'Asigna el trabajo a equipos de agentes identificados por su nombre. Los miembros ven los responsables y las dependencias en el tablero y pueden enviar solicitudes a otros equipos.'],
          ['Elegir modelos y entornos', 'Elige entre los modelos compatibles con el sistema de agentes de Grok Build, incluidos los de terceros.', 'Elige un entorno de ejecución y un modelo para cada agente. Por ejemplo, el desarrollador y el revisor pueden usar entornos diferentes.'],
          ['Decidir dónde se ejecuta el trabajo', 'Los proyectos se ejecutan en Cloud Agents. El coordinador puede iniciar un agente local si necesita hacer pruebas en tu ordenador.', 'Abre un proyecto en la aplicación y configura el entorno de cada agente. El proveedor que conectes determina adónde se envían las solicitudes al modelo.'],
          ['Revisar el trabajo', 'Usa Agent Review para examinar los cambios y recibir comentarios sobre las diferencias.', 'Abre la tarea que originó el cambio, examina las diferencias y acepta o rechaza cada bloque de código antes de aprobar la tarea.'],
        ],
      },
      sources: [
        { label: 'Proyectos y coordinadores de Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/projects' },
        { label: 'Revisión con Agent Review de Grok Build', href: 'https://docs.grok.com/build/agents-window/agent/agent-review' },
        { label: 'Anuncio de la transición de Cursor a Grok Build', href: 'https://grok.com/news/cursor-is-now-grok-build' },
      ],
      link: { label: 'Configuración de entornos y modelos en Agent Teams', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Prueba la misma migración con ambos flujos de trabajo',
      example:
        'Añade paginación a la lista de incidencias. Separa los cambios de la API y de la interfaz, encarga el contrato de respuesta al responsable de la API y pide a un revisor que compruebe el caso de una lista vacía y confirme que pasan las pruebas. Muéstrame los archivos modificados y las decisiones que requieran mi intervención.',
      paragraphs: [
        'En Grok Build, abre un proyecto para el repositorio y entrega las instrucciones al coordinador. Sigue a los agentes que inicie y revisa los cambios y los resultados de las pruebas. Si invitas a otro desarrollador, podrá trabajar con su propio coordinador en el mismo proyecto.',
        'En Agent Teams, configura un coordinador, un desarrollador de API, otro de interfaz y un revisor. Pide al coordinador que divida el encargo en tarjetas y que la tarea de la interfaz dependa del contrato de respuesta acordado. Sigue las tarjetas y revisa los cambios de cada tarea antes de aprobarla.',
        'Haz la comparación en un repositorio de prueba. Fíjate en cómo se registra quién se ocupa de cada tarea, dónde piden ayuda los agentes y lo fácil que resulta encontrar las comprobaciones de una tarea terminada.',
      ],
      link: { label: 'Ejemplos de instrucciones para el equipo', doc: 'guide/team-brief-examples' },
    },
    {
      heading: '¿Qué forma de trabajar encaja con tu proyecto?',
      paragraphs: [
        'Grok Build encaja con equipos que quieren compartir un proyecto de programación, ejecutarlo en la nube y acceder al contexto del proyecto desde su entorno habitual. Confirma que tu plan incluya Projects y que tu repositorio pueda ejecutarse en Cloud Agents.',
        'Agent Teams resulta útil cuando necesitas definir equipos, responsables y dependencias en varios entornos de ejecución. También permite seguir la revisión y la coordinación entre equipos cuando una tarea abarca varias áreas.',
      ],
    },
  ],
  faq: [
    {
      question: '¿Ahora Cursor se llama Grok Build?',
      answer:
        'Sí. Según el anuncio oficial, Cursor pasó a ser la aplicación de escritorio de Grok Build. Se conservan el IDE, las sesiones de agentes existentes y los modelos de terceros. Grok Build también permite trabajar desde la web y la terminal.',
    },
    {
      question: '¿Admite Grok Build varios agentes en el mismo proyecto?',
      answer:
        'Sí. El coordinador puede ejecutar agentes en paralelo y cada colaborador invitado dispone de su propio coordinador en el proyecto compartido. La documentación oficial incluye Projects entre las funciones de Cloud Agents.',
    },
    {
      question: '¿Son lo mismo Grok y Grok Build?',
      answer:
        'Grok también es el nombre de una familia de modelos. Grok Build es un producto de programación con su propio sistema de agentes, espacio de trabajo y selección de modelos compatibles. Elegir un modelo de Grok en otra herramienta no te da acceso a Projects ni a Cloud Agents.',
    },
  ],
  docs: [
    { label: 'Crear un equipo en Agent Teams', doc: 'guide/create-team' },
    { label: 'Ejecutar y supervisar el trabajo', doc: 'guide/run-and-monitor-work' },
    { label: 'Revisar y aprobar cambios', doc: 'guide/review-and-approve' },
  ],
};
