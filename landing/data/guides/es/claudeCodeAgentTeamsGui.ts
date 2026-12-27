import type { GuideContent } from '../../guidePages';

export const claudeCodeAgentTeamsGui: GuideContent = {
  title: 'Interfaz gráfica para equipos de agentes de Claude Code',
  description:
    'Gestiona gratis un equipo de agentes de Claude Code en macOS, Windows y Linux. Consulta tareas, mensajes, registros y cambios de código en una sola ventana.',
  heading: 'Una interfaz gráfica de escritorio para equipos de agentes de Claude Code',
  intro: [
    'Seguir una sesión de Claude Code en la terminal es sencillo. Cuando varios agentes trabajan en el mismo proyecto, necesitas saber quién se encarga de cada tarea, quién espera una respuesta y qué ha cambiado en el código.',
    'Agent Teams reúne toda esa información en una ventana. Es una aplicación de escritorio gratuita y de código abierto, independiente de Claude Code. Claude Code sigue ejecutándose en tu ordenador y se comunica con el proveedor del modelo. La aplicación añade un coordinador, agentes con funciones específicas, un tablero de tareas, mensajes, registros y revisión de código.',
  ],
  screenshot: 'screenshots/8.png',
  screenshotAlt: 'Detalles de la tarea, archivos adjuntos y registros de ejecución',
  sections: [
    {
      heading: 'Qué puedes ver y hacer',
      list: {
        items: [
          'Sigue las tareas en un tablero kanban que los agentes actualizan a medida que avanzan.',
          'Abre una tarea para consultar su descripción, responsable, comentarios, adjuntos y registros de ejecución.',
          'Escribe directamente al coordinador o a otro agente, o inicia un chat en grupo con varios de ellos.',
          'Revisa los cambios de una tarea y acepta o rechaza bloques de código por separado, o deja un comentario.',
          'Si un agente no arranca, consulta el estado de inicio y el diagnóstico. Cuando sea compatible, vuelve a iniciar solo ese agente sin reiniciar el equipo entero.',
          'Consulta qué servicios han iniciado los agentes en segundo plano, abre sus enlaces y detén los servicios que ya no necesites.',
        ],
      },
      link: { label: 'Cómo avanza el trabajo de los agentes en la aplicación', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Cómo configurar un equipo de Claude Code',
      list: {
        ordered: true,
        items: [
          'Instala la aplicación y abre la carpeta del proyecto en el que trabajarán los agentes. Conviene usar un proyecto con Git porque la revisión de cambios depende de él.',
          'Espera a que la aplicación detecte Claude Code. Si aún no has iniciado sesión, hazlo desde la aplicación o ejecuta "claude auth login" en una terminal.',
          'Crea un equipo con un coordinador, un desarrollador y un revisor. Elige un modelo de Claude para cada uno o conserva el predeterminado de tu configuración de Claude Code.',
          'Decide cuánta autonomía tendrán los agentes. La aprobación automática de herramientas está activada de forma predeterminada. Si prefieres aprobar cada solicitud y el entorno elegido lo permite, desactiva esa opción en los ajustes de inicio.',
          'Inicia el equipo y explica al coordinador lo que quieres conseguir.',
        ],
      },
      link: { label: 'Configurar el entorno de Claude Code', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Dale al coordinador un encargo que pueda dividir en tareas',
      paragraphs: [
        'El coordinador convierte tu objetivo en tareas, así que unas instrucciones claras importan más que el número de agentes. Especifica el resultado que buscas, qué partes del código pueden cambiar, cuáles deben quedar intactas y cómo comprobar el resultado.',
      ],
      example:
        'Añade la opción de exportar a CSV en la página de informes. Limita los cambios al módulo de informes y deja intacta la autenticación. Pide al revisor que haga una prueba con un archivo grande. Consúltame antes de ampliar el alcance y envíame el resultado de la prueba cuando esté listo.',
      link: { label: 'Más ejemplos de instrucciones para el equipo', doc: 'guide/team-brief-examples' },
    },
    {
      heading: 'Cuándo conviene trabajar en equipo',
      paragraphs: [
        'Un equipo resulta útil cuando puedes dividir el trabajo en tareas independientes o quieres que un agente revise el trabajo de otro. También consume más tokens que un agente solo y, si dos agentes editan el mismo archivo, pueden interferir entre sí.',
        'Para una corrección pequeña, usa el modo individual. Tendrás un equipo de un solo agente con el mismo tablero, los registros y la revisión de código. Si el trabajo crece, podrás añadir más agentes.',
      ],
    },
    {
      heading: 'Adónde se envía tu código',
      paragraphs: [
        'Los equipos, las tareas y los mensajes se guardan en tu ordenador. Agent Teams no almacena tu código en la nube. Claude Code sigue enviando al proveedor del modelo las instrucciones y el contenido de los archivos que necesita, según las condiciones de ese proveedor.',
      ],
      link: { label: 'Privacidad y datos locales', doc: 'reference/privacy-local-data' },
    },
  ],
  faq: [
    {
      question: '¿Es la función de equipos de agentes que incluye Claude Code?',
      answer:
        'No. Agent Teams es una aplicación de escritorio independiente y de código abierto. Claude Code es uno de los entornos de ejecución compatibles. La aplicación tiene su propio tablero, sistema de mensajes y proceso de revisión.',
    },
    {
      question: '¿Puedo usar el acceso a Claude que ya tengo?',
      answer:
        'Sí. Puedes iniciar sesión en Claude Code o usar una clave de API. La aplicación es gratuita. Los límites de uso y los costes de Claude dependen de tu acuerdo con el proveedor.',
    },
    {
      question: '¿Todos los agentes tienen que usar Claude?',
      answer:
        'No. Puedes usar Claude Code en todo el equipo o elegir modelos de Codex u OpenCode para algunos miembros.',
    },
  ],
  docs: [
    { label: 'Inicio rápido', doc: 'guide/quickstart' },
    { label: 'Crear un equipo', doc: 'guide/create-team' },
    { label: 'Revisión de código', doc: 'guide/code-review' },
    { label: 'Solución de problemas', doc: 'guide/troubleshooting' },
  ],
};
