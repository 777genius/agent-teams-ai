import type { GuideContent } from '../../guidePages';

export const paperclip: GuideContent = {
  title: 'Agent Teams vs. Paperclip para la orquestación de agentes de IA',
  description: 'Compara Paperclip y Agent Teams en seguimiento de objetivos, programación de tareas, control del presupuesto, colaboración en tiempo real y revisión de código por tarea.',
  heading: 'Agent Teams frente a Paperclip',
  intro: [
    'Paperclip permite que una organización gestione desde un mismo lugar sus objetivos, agentes, incidencias asignadas y gastos. Agent Teams ofrece al coordinador y a los demás agentes un espacio compartido para dividir el trabajo, intercambiar mensajes y revisar los cambios mientras avanza el proyecto.',
    'Ambas herramientas permiten delegar trabajo en agentes. La diferencia principal está en qué necesitas supervisar. Paperclip se centra en gestionar el trabajo continuo de toda la organización. Agent Teams facilita el seguimiento de los traspasos entre agentes y la revisión de los resultados mientras el equipo trabaja.',
  ],
  screenshot: 'screenshots/1.png',
  screenshotAlt: 'Tablero kanban con mensajes del equipo y tareas de los agentes',
  sections: [
    {
      heading: 'Cómo se organiza el trabajo en cada herramienta',
      table: {
        head: ['Pregunta', 'Paperclip', 'Agent Teams'],
        rows: [
          ['¿Cómo se estructura el trabajo?', 'Mediante objetivos de empresa, proyectos, funciones del organigrama e incidencias asignadas.', 'Mediante objetivos del equipo, coordinadores y agentes identificados por su nombre y tareas vinculadas en un tablero compartido.'],
          ['¿Cuándo se activa un agente?', 'Los heartbeats pueden activar al agente según un horario, cuando recibe una tarea o cuando hay una intervención de seguimiento.', 'El coordinador delega el trabajo en tiempo real y los agentes actualizan las tareas e intercambian mensajes durante la ejecución.'],
          ['¿Cómo se controla el gasto?', 'Define presupuestos por empresa, agente o proyecto. Cuando el gasto registrado alcanza ciertos umbrales, puede activar alertas y pausas.', 'Consulta el consumo de tokens y el coste cuando el entorno los comunique. Usa los ajustes de presupuesto disponibles para tu flujo de trabajo.'],
          ['¿Cómo se revisa el trabajo?', 'Consulta el historial de conversaciones de las incidencias, los resultados entregados y las fases de aprobación configuradas.', 'Revisa los cambios desde la tarea y acepta, rechaza o comenta los bloques de código que correspondan.'],
        ],
      },
      sources: [
        { label: 'Organización, tareas y heartbeats en Paperclip', href: 'https://github.com/paperclipai/paperclip#readme' },
        { label: 'Costes y control del presupuesto en Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/costs/' },
        { label: 'Aprobaciones en Paperclip', href: 'https://docs.paperclip.ing/guides/day-to-day/approvals/' },
      ],
      link: { label: 'Revisión de código en Agent Teams', doc: 'guide/code-review' },
    },
    {
      heading: 'Elige según el trabajo que necesites supervisar',
      paragraphs: [
        'Para una lista semanal de tareas de mantenimiento, Paperclip permite asignar funciones permanentes, activar agentes cuando llegue trabajo, consultar el gasto registrado y exigir aprobación antes de continuar con cambios delicados.',
        'Para una tarde de depuración, prueba Agent Teams en un repositorio pequeño de prueba. Pide a un agente que reproduzca el error, a otro que lo corrija y a un tercero que verifique la corrección de forma independiente. Sigue el traspaso en el tablero y revisa los cambios cuando estén listos.',
        'Para que la comparación sea justa, usa el mismo código de partida y el mismo modelo siempre que esté disponible. Anota qué decisiones requirieron tu intervención, dónde quedaron registradas las comprobaciones y si puedes auditar el resultado más adelante.',
      ],
      example: 'Evita que las solicitudes que llegan dos veces creen registros duplicados. Empieza con una prueba que falle, asigna la implementación a un solo agente y pide a un revisor que compruebe tanto los reintentos como el funcionamiento normal. Deja el despliegue en manos de una persona.',
      link: { label: 'Ejecutar y supervisar el trabajo en Agent Teams', doc: 'guide/run-and-monitor-work' },
    },
  ],
  faq: [
    {
      question: '¿Qué es un heartbeat en Paperclip?',
      answer: 'Es una ejecución de un agente que se activa según un horario, al asignar una tarea o ante otro evento compatible. Paperclip usa los heartbeats para entregar al agente el trabajo y el contexto que necesita.',
    },
    {
      question: '¿Admiten ambas herramientas distintos entornos de ejecución para los agentes?',
      answer: 'Sí. Paperclip utiliza adaptadores. Agent Teams te permite elegir un entorno configurado y un modelo por agente. Comprueba qué opciones de integración y autenticación necesitas en cada herramienta.',
    },
  ],
  docs: [
    { label: 'Crear un equipo', doc: 'guide/create-team' },
    { label: 'Comparar proveedores y entornos de ejecución', doc: 'reference/providers-runtimes' },
    { label: 'Revisar y aprobar el trabajo', doc: 'guide/review-and-approve' },
  ],
};
