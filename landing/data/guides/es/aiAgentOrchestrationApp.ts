import type { GuideContent } from '../../guidePages';

export const aiAgentOrchestrationApp: GuideContent = {
  title: 'Orquestación de agentes de IA en el escritorio | Agent Teams',
  description:
    'Coordina agentes de IA en macOS, Windows y Linux con una aplicación gratuita de código abierto. Define objetivos, reparte funciones y aprueba los resultados.',
  heading: 'Orquestación de agentes de IA desde una aplicación de escritorio',
  intro: [
    'Orquestar agentes implica mucho más que escribir código. Hay que dividir un objetivo en tareas, decidir quién se ocupa de cada una, pasar los resultados al siguiente agente, detectar bloqueos y determinar cuándo ha terminado el trabajo.',
    'Con Agent Teams puedes hacerlo desde una ventana nativa de tu ordenador. Describe al coordinador qué quieres conseguir. Él delega las tareas y te comunica los resultados, los bloqueos y las decisiones que has preferido reservarte.',
  ],
  screenshot: 'screenshots/2.png',
  screenshotAlt: 'Organigrama con equipos, agentes y tareas activas',
  sections: [
    {
      heading: 'Del objetivo al trabajo terminado',
      list: {
        ordered: true,
        items: [
          'Explica al coordinador qué resultado esperas, qué límites debe respetar y qué comprobaciones debe realizar.',
          'El coordinador crea las tareas y las asigna según la función de cada agente.',
          'Los agentes trabajan en paralelo, se envían mensajes y actualizan sus tareas.',
          'Un revisor comprueba el resultado y devuelve lo que necesita correcciones.',
          'El coordinador te informa de lo que se ha hecho y te consulta si algo queda fuera del encargo.',
        ],
      },
      link: { label: 'De la instalación a la primera tarea delegada', doc: 'guide/quickstart' },
    },
    {
      heading: 'Funciones, equipos y traspaso de tareas',
      paragraphs: [
        'Empieza con un coordinador, un desarrollador y un revisor. Así podrás ver cómo funcionan la delegación y la revisión antes de añadir más agentes. Un equipo admite hasta 30 agentes. Con cada incorporación aumentan el volumen de registros, el consumo de recursos del proveedor y la posibilidad de conflictos.',
        'En proyectos grandes puedes crear varios equipos. Si una tarea depende de otro equipo, un agente puede escribirle y transmitir la respuesta al suyo. Puedes agrupar los equipos en departamentos o unidades y consultar su estado y el avance de las tareas en un mapa en tiempo real.',
      ],
      link: { label: 'Crear un equipo', doc: 'guide/create-team' },
    },
    {
      heading: 'Decide cuánta autonomía tendrán los agentes',
      paragraphs: [
        'Deja que los agentes se encarguen de los cambios rutinarios y aumenta la supervisión cuando trabajen con código sensible, realicen operaciones de Git o publiquen versiones.',
      ],
      list: {
        items: [
          'Puedes aprobar las acciones de las herramientas una a una cuando se admita esta opción. La aprobación automática está activada de forma predeterminada. Revisa este ajuste antes del primer inicio.',
          'Recibe avisos cuando termine una tarea, un agente necesite una respuesta o se produzca un error.',
          'Consulta en la página Attention las tareas y los mensajes sin leer que requieren tu atención en todos los equipos.',
          'Fija presupuestos mensuales de tokens o de coste estimado y configura alertas.',
        ],
      },
      link: { label: 'Canales de notificación', doc: 'guide/notification-channels' },
    },
    {
      heading: 'Tareas recurrentes',
      paragraphs: [
        'Puedes programar la ejecución de un agente o de todo un equipo, definir una frecuencia y elegir la zona horaria. Cada programación muestra las próximas ejecuciones y guarda el historial. Las plantillas de equipo te permiten reutilizar funciones e instrucciones sin copiar tareas ni conversaciones anteriores.',
      ],
    },
    {
      heading: '¿Por qué una aplicación de escritorio?',
      paragraphs: [
        'Tus proyectos, herramientas y sesiones ya están en tu ordenador. La aplicación detecta las instalaciones de Claude Code, Codex y OpenCode, lee el proyecto local y guarda los datos del equipo en el disco. En la misma ventana tienes una terminal, un editor de código y una vista para revisar los cambios.',
        'Trabajar en local puede requerir conexión a internet. Si un agente usa un modelo alojado en la nube, envía al proveedor el contexto que necesita. Si prefieres ejecutar el modelo en tu propio equipo, puedes conectar un servidor local como Ollama o LM Studio, siempre que el modelo pueda usar herramientas.',
      ],
      link: { label: 'Qué datos se quedan en tu equipo y cuáles se envían', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: '¿Solo sirve para programar?',
      answer:
        'No. Además del desarrollo de software, la aplicación permite gestionar otros proyectos. Incluye plantillas para ventas, asistencia, operaciones y formación.',
    },
    {
      question: '¿Cuánto cuesta?',
      answer:
        'La aplicación es gratuita y de código abierto. Puedes empezar con un modelo gratuito sin registrarte ni usar una clave de API. Si eliges modelos de pago, el proveedor que conectes te cobrará por su uso.',
    },
    {
      question: '¿Qué hago si un agente se queda bloqueado?',
      answer:
        'Abre su estado para consultar el diagnóstico, envíale un mensaje o reinícialo. Si la aplicación detecta que ha dejado de avanzar, también puede enviarle un breve recordatorio con una frecuencia limitada.',
    },
  ],
  docs: [
    { label: 'Instalación', doc: 'guide/installation' },
    { label: 'Flujo de trabajo de los agentes', doc: 'guide/agent-workflow' },
    { label: 'Ejemplos de instrucciones para el equipo', doc: 'guide/team-brief-examples' },
    { label: 'Integración con MCP', doc: 'guide/mcp-integration' },
  ],
};
