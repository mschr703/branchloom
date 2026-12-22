<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>Orquestación de agentes de programación con IA y planificación colaborativa de proyectos para Windows.</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Descargar para Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/es/">Sitio web</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/es/demo/">Demo interactiva</a> &nbsp;·&nbsp;
  <a href="#tu-primera-tarea">Inicio rápido</a> &nbsp;·&nbsp;
  <a href="#otras-funciones">Funciones</a> &nbsp;·&nbsp;
  <a href="#ejecutar-desde-el-código-fuente">Compilar desde el código fuente</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <a href="de.md">Deutsch</a> · <a href="fr.md">Français</a> · <a href="zh-CN.md">简体中文</a> · <a href="ru.md">Русский</a> · <strong>Español</strong> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="ja.md">日本語</a>
</p>

Dibuja una función en la pizarra y divídela en tareas. Puedes usar Codex CLI para una tarea y Claude Code para otra, cada una en su propio árbol de trabajo de Git. Revisa los cambios antes de integrarlos. Trabaja en una carpeta local o invita a alguien a tu tablero (versión preliminar). Puedes planificar sin una cuenta de IA.

[![Mover una tarea a planificación y buscarla por nombre en la tabla de Branchloom](../assets/atlas-tasks.gif)](https://gitbranchloom.com/es/demo/)

*Las grabaciones muestran Branchloom para Windows. El proyecto de ejemplo se llama Atlas y es una guía de senderismo. Las tareas y los perfiles de los agentes son ficticios. [Ver el tablero](../assets/atlas-board.png) · [Ver la tabla](../assets/atlas-table.png)*

[Probar la demo de Branchloom en el navegador](https://gitbranchloom.com/es/demo/) · [Buscar en la documentación](https://gitbranchloom.com/es/docs/)<br>
La simulación usa datos de ejemplo y no ejecuta agentes.

## Tu primera tarea

1. **Abre un proyecto.** Descarga el instalador `Branchloom-Setup-<version>.exe` de la [última versión para Windows](https://github.com/mschr703/branchloom/releases/latest). Abre una carpeta que contenga tu código. Si quieres trabajar en paralelo con copias aisladas, elige un repositorio Git que ya tenga un primer commit.
2. **Prueba el tablero.** Con la interfaz en inglés, selecciona **New task**, escribe «Documentar cómo ejecutar las pruebas» y pulsa Intro. Cambia a **Table** para asignar a esa misma tarjeta un siguiente paso, una fecha o una prioridad.
3. **Configura un agente.** Instala la herramienta de línea de comandos (CLI) por separado e inicia sesión con tu proveedor. El proveedor gestiona tu cuenta y establece las tarifas y los límites de uso. En **Agents**, comprueba la configuración con el [diagnóstico de agentes](../AGENT_DIAGNOSTICS.md) y elige un perfil para la tarea. Branchloom admite Codex CLI, Claude Code, Gemini CLI y Antigravity CLI (versión preliminar), además de comandos personalizados.
4. **Elige dónde trabajará el agente.** Por defecto, usará la carpeta del proyecto. Si prefieres una copia de trabajo aislada, activa un [árbol de trabajo de Git](../WORKTREES.md) independiente antes de iniciar el agente. Revisa los [cambios](../DIFF_REVIEW.md) y los resultados de las pruebas antes de la integración.

El instalador aún no está firmado. La aplicación instalada te pide confirmación antes de aplicar actualizaciones. Las versiones portátiles y las copias del código fuente se actualizan de forma manual. Las grabaciones muestran la versión del código fuente actual, que puede incluir cambios posteriores al instalador publicado.

**Idiomas de la aplicación** · Alemán, inglés, francés, chino simplificado y ruso. Elige un idioma en los ajustes (**Settings** en inglés). El grado de traducción varía según la vista y algunos controles siguen en alemán. Los otros tres idiomas que aparecen al principio de esta página, incluido el español, solo están disponibles para el README.

## Esboza una función antes de decidir si implementarla

Imagina que quieres añadir mapas sin conexión a la guía de senderismo. Dibuja lo que ocurre cuando alguien guarda una ruta, pierde la cobertura y vuelve a abrir el mapa. Conecta los pasos, añade notas y compara el plan con el código. El esquema sigue siendo un borrador hasta que decidas qué llevar al tablero.

![Recorrido por las herramientas de la pizarra, ampliación de la ruta y cambio de tema](../assets/atlas-canvas.gif)

[Ver la imagen fija](../assets/atlas-whiteboard.png) · [Guía de la pizarra](../WHITEBOARD.md) · [Planificar flujos de trabajo](../WORKFLOW_PLANNING.md)

## Coordina el trabajo en equipo (versión preliminar)

Un agente puede preparar los datos del mapa mientras otro desarrolla la vista sin conexión. Acuerda con tu equipo qué debe entregar el primer agente y deja que el segundo pregunte por el formato de los datos. Después, revisa los resultados con el resto del equipo.

- **Comparte un proyecto.** Únete a un proyecto alojado con un código de invitación. Para alojar el tuyo, [conecta tus dispositivos mediante Tailscale](../TEAM_TAILNET_PREVIEW.md) y deja Branchloom abierto en el equipo anfitrión. Cada miembro ve solo los proyectos compartidos con él.
- Importa un tablero de Trello en Ideas. Elige las tarjetas, revisa los títulos y las descripciones y pide al gestor un plan. Revisa la propuesta antes de incorporar las tareas al Kanban.
- **Planifica en equipo.** Consulta quién está trabajando en el proyecto, comenta una tarjeta y envía una propuesta de cambio para que la apruebe el propietario o un administrador del proyecto. Los tableros, las conversaciones y los borradores compartidos quedan vinculados al proyecto.
- **Elige el dispositivo de ejecución.** Cada miembro puede utilizar su propia copia de trabajo y su propia CLI. El permiso para iniciar un agente y el permiso para compartir sus resultados se conceden por separado.
- **Comprueba el resultado.** Compara los archivos, las revisiones y, cuando esté disponible, la vista previa compartida. Que coincidan los campos de datos no basta para demostrar que la aplicación terminada funciona.

Branchloom Cloud está en fase beta. Pronto podrás contratar Premium. En [Discord](https://discord.gg/cFXXkQjUV6) publicamos novedades y, de vez en cuando, códigos de prueba gratuitos para Cloud.

[Espacio de trabajo del equipo](../TEAM_SYNC.md) · [Traspaso de tareas entre agentes](../TEAM_MEMBER_HANDOFF.md) · [Revisión en equipo](../TEAM_REVIEW.md)

## Recuerda por qué se tomó una decisión

Vincula una nota de campo con el mapa sin conexión y con el commit de Git correspondiente. Sigue esos enlaces cuando necesites contexto para la siguiente tarea. El grafo muestra las conexiones entre las notas que has guardado.

![Navegación por las notas enlazadas en el tema oscuro y filtro del grafo para ver solo las notas vecinas](../assets/atlas-notes.gif)

[Ver la imagen fija](../assets/atlas-memory.png) · [Guía de memoria](../MEMORY.md) · [Conversaciones del proyecto](../PROJECT_CHAT.md)

## Otras funciones

| Si quieres… | Prueba estas opciones |
| --- | --- |
| Recopilar solicitudes | [Ideas](../IDEAS.md), [importación selectiva desde Trello](../IMPORT.md), archivos adjuntos y [entrada de voz](../VOICE.md) opcional. |
| Planificar una versión | [Calendario](../CALENDAR.md), hitos, etiquetas, prioridades, división de tareas, dependencias y [cambios en bloque](../BULK_BOARD.md). |
| Trabajar en cambios independientes | [Ejecuciones en paralelo](../PARALLEL_RUNS.md), entornos de desarrollo por tarjeta, el terminal del proyecto y [detección de conflictos](../CONFLICT_RADAR.md). |
| Automatizar una secuencia repetitiva | [Pasos de un flujo de trabajo](../WORKFLOW_STEPS.md), [colas](../QUEUE.md) opcionales con límite de tiempo y puntos de aprobación explícita. |
| Responder a un agente bloqueado | [Bandeja de decisiones](../DECISION_INBOX.md), preguntas vinculadas, [revisiones de tareas](../TASK_REVISIONS.md) y reanudación de sesiones cuando sea compatible. |
| Revisar una interfaz | [Bocetos de interfaz](../CARD_WIREFRAME.md), [vista previa web local](../BROWSER.md), capturas de pantalla y una breve [reproducción del fallo](../BUG_REPLAY.md). |
| Rastrear un cambio | [Actividad](../ACTIVITY.md), [registros de sesión](../SESSION_EVIDENCE.md) guardados, historial de Git y [cola de integración](../INTEGRATION_QUEUE.md). |
| Consultar el proyecto desde el móvil | Una [aplicación complementaria para iPhone en versión preliminar](../MOBILE_IOS.md) de solo lectura (vista previa interna en TestFlight; no ejecuta agentes ni edita tarjetas) que permite consultar la información autorizada del equipo. |

## Dónde se guardan tus datos

Los metadatos de los proyectos locales se guardan en SQLite. El agente usa los permisos de la CLI y la cuenta del proveedor configurados en el dispositivo donde se ejecuta. Los datos del proyecto compartido se envían al coordinador. El acceso de los agentes al navegador está desactivado por defecto y requiere una dirección local aprobada. La [pausa segura](../PROJECT_PAUSE.md) impide que se inicien nuevos trabajos a partir del siguiente punto de control. Para detener un proceso en curso, abre la sesión correspondiente.

## Ejecutar desde el código fuente

Usa Windows 11, Node.js 24.15+ y Git. Si no hay un binario precompilado compatible, es posible que las dependencias nativas requieran las herramientas de compilación Visual Studio C++ Build Tools.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

El comando de desarrollo inicia Vite en `127.0.0.1:5181` y abre Electron. Pulsa **Ctrl+C** para detenerlo. Para generar una versión de producción, ejecuta `npm run build` y después `npm start`. El [diagnóstico de agentes](../AGENT_DIAGNOSTICS.md) te ayuda a localizar las herramientas instaladas. El inicio de sesión y los créditos del proveedor se gestionan por separado.

[Arquitectura](../ARCHITECTURE.md) · [Mapa del repositorio](../REPO_MAP.md) · [Cómo contribuir](../../CONTRIBUTING.md) · [Guía de versiones](../RELEASE.md)

¿Sigues Branchloom o lo estás probando en Windows? Marca el repositorio con una estrella para seguir las versiones o abre una [issue](https://github.com/mschr703/branchloom/issues) con comentarios o informes de errores.

## Licencia

El código fuente actual está disponible bajo la licencia [PolyForm Noncommercial 1.0.0](../../LICENSE). El uso comercial requiere una licencia independiente por escrito. Las versiones anteriores publicadas bajo la licencia MIT conservan sus condiciones originales. [Detalles de la licencia](../COMMERCIAL_LICENSING.md)
