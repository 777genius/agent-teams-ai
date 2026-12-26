import type { GuideContent } from '../../guidePages';

export const claudeCodeCodexOpencodeTeam: GuideContent = {
  title: 'Claude Code, Codex y OpenCode en un equipo | Agent Teams',
  description:
    'Combina agentes de Claude Code, Codex y OpenCode en un equipo. Elige un entorno y un modelo por agente y comparte tareas, mensajes y revisiones.',
  heading: 'Cómo usar Claude Code, Codex y OpenCode en un mismo equipo',
  intro: [
    'Si usas varios agentes de programación, seguramente ya hayas pasado información de uno a otro a mano. Copias un plan de una terminal, lo pegas en otra y pides a un tercer agente que compruebe el resultado.',
    'Con Agent Teams, los agentes forman parte del mismo equipo. Cada uno tiene su propio entorno de ejecución y modelo, y todos comparten las tareas, los comentarios y las revisiones en un solo lugar.',
  ],
  screenshot: 'screenshots/15.png',
  screenshotAlt: 'Selección de proveedores y modelos de IA para cada agente del equipo',
  sections: [
    {
      heading: 'Qué ofrece cada entorno de ejecución',
      table: {
        head: ['Entorno', 'Modelos', 'Acceso'],
        rows: [
          ['Claude Code', 'Modelos de Claude', 'Inicio de sesión en Claude Code o clave de API'],
          ['Codex', 'Modelos de OpenAI', 'Inicio de sesión en Codex o clave de API'],
          [
            'OpenCode',
            'Modelos de numerosos proveedores y servidores locales',
            'Modelo gratuito sin iniciar sesión o acceso a un proveedor compatible',
          ],
        ],
      },
      paragraphs: [
        'Para empezar basta con uno de los tres. Configura el que ya usas, comprueba que un equipo pequeño arranque bien y luego añade otro.',
      ],
      link: { label: 'Proveedores y entornos de ejecución', doc: 'reference/providers-runtimes' },
    },
    {
      heading: 'Una primera combinación de agentes',
      list: {
        items: [
          'Coordinador con Claude Code o Codex. Confía la coordinación al proveedor que te ofrezca más garantías.',
          'Desarrollador con OpenCode. Tendrás una gran variedad de modelos para implementar los cambios.',
          'Revisor con un modelo distinto al del desarrollador. Un segundo modelo puede detectar errores que al primero se le suelen escapar.',
        ],
      },
      paragraphs: [
        'Usar un único proveedor facilita el diagnóstico de problemas, pero si se alcanza un límite de solicitudes compartido, todo el equipo puede detenerse. Combinar proveedores reparte el riesgo y requiere algo más de configuración. Puedes empezar con esta combinación.',
      ],
    },
    {
      heading: 'Cómo configurar el equipo',
      list: {
        ordered: true,
        items: [
          'Instala la aplicación. Detectará Claude Code, Codex y OpenCode si ya están instalados y te guiará para configurar los que falten.',
          'Comprueba que hayas iniciado sesión en cada proveedor que quieras usar y que el modelo que buscas figure en su lista.',
          'Crea un equipo y elige un proveedor y un modelo para cada miembro.',
          'Encarga primero una tarea pequeña a cada entorno. Así podrás distinguir los problemas de configuración de los del propio trabajo.',
          'Inicia el equipo completo y da instrucciones al coordinador.',
        ],
      },
      link: { label: 'Configuración de los entornos paso a paso', doc: 'guide/runtime-setup' },
    },
    {
      heading: 'Cómo colaboran los agentes',
      paragraphs: [
        'Los agentes pueden colaborar aunque usen distintos entornos. Un coordinador con Claude Code puede asignar una tarea a un desarrollador con OpenCode y un revisor con Codex puede comentar el resultado. Todos usan el mismo tablero y pueden enviarse mensajes.',
        'Gestionas todo el equipo desde un mismo sitio. Abre una tarea para ver quién se encarga de ella, leer los comentarios y registros, y revisar los cambios de código. Luego puedes aprobarla o pedir una corrección.',
        'Este es un ejemplo de instrucciones para un equipo mixto.',
      ],
      example:
        'Coordinador, divide la reescritura de la página de ajustes en tareas pequeñas. Desarrollador, impleméntalas una a una y publica el resultado de las pruebas en cada tarea. Revisor, comprueba que los cambios correspondan a su tarea y devuelve los que excedan el alcance acordado.',
      link: { label: 'Flujo de trabajo de los agentes', doc: 'guide/agent-workflow' },
    },
    {
      heading: 'Diferencias que debes tener en cuenta',
      list: {
        items: [
          'Las funciones varían según el entorno. Los registros y las transcripciones pueden ser más detallados en unos que en otros.',
          'Cada proveedor establece sus propios límites de solicitudes, condiciones de acceso a los modelos y tarifas.',
          'El nombre del modelo se envía al entorno sin modificarlo. Si se rechaza, comprueba primero el nombre en ese entorno.',
          'Si varios agentes trabajan en la misma copia del repositorio, sus cambios pueden entrar en conflicto. Los agentes de OpenCode pueden usar árboles de trabajo de Git independientes para evitarlo.',
        ],
      },
      link: { label: 'Estrategia de Git y árboles de trabajo', doc: 'guide/git-worktree-strategy' },
    },
  ],
  faq: [
    {
      question: '¿Necesito tres suscripciones?',
      answer:
        'No. Puedes empezar con el modelo gratuito de OpenCode, que no requiere registro ni clave de API, o usar el acceso que ya tienes a un proveedor.',
    },
    {
      question: '¿Puedo cambiar el modelo de un agente más adelante?',
      answer:
        'Sí. Puedes configurar el proveedor y el modelo de cada miembro del equipo. Tras un cambio, prueba con una tarea pequeña antes de asignarle trabajos más grandes.',
    },
    {
      question: '¿También puedo usar modelos locales?',
      answer:
        'Sí. Puedes conectar Ollama, LM Studio, llama.cpp y otros servidores compatibles con OpenAI a través de OpenCode. El modelo debe admitir llamadas a herramientas. La aplicación lo comprueba antes del inicio.',
    },
  ],
  docs: [
    { label: 'Inicio rápido', doc: 'guide/quickstart' },
    { label: 'Crear un equipo', doc: 'guide/create-team' },
    { label: 'Revisión de código', doc: 'guide/code-review' },
    { label: 'Preguntas frecuentes', doc: 'reference/faq' },
  ],
};
