import type { Phrases } from './phrase-book';

/** What the main process reports in German only about the team whiteboard: English, French, Chinese, Russian. */
export const teamWhiteboardMessages = {
  // The agent for conversations
  'Wähle in den Einstellungen einen Workflow-Agenten mit Codex oder Claude Code.': ['Choose a workflow agent with Codex or Claude Code in the settings.', 'Choisissez dans les réglages un agent de workflow Codex ou Claude Code.', '请在设置中选择使用 Codex 或 Claude Code 的工作流智能体。', 'Выберите в настройках агента рабочего процесса с Codex или Claude Code.'],
  'Wähle ein aktives Standardprofil mit Codex oder Claude Code ohne eigene Startoptionen.': ['Choose an active default Codex or Claude Code profile without custom start options.', 'Choisissez un profil Codex ou Claude Code standard actif, sans options de démarrage personnalisées.', '请选择未自定义启动选项且已启用的 Codex 或 Claude Code 默认配置。', 'Выберите активный стандартный профиль Codex или Claude Code без собственных параметров запуска.'],
  'Der Agent konnte nicht antworten. Prüfe CLI, Anmeldung und Workflow-Modell.': ['The agent could not answer. Check the CLI, sign-in and workflow model.', 'L’agent n’a pas pu répondre. Vérifiez la CLI, la connexion et le modèle de workflow.', '智能体无法作答。请检查 CLI、登录状态和工作流模型。', 'Агент не смог ответить. Проверьте CLI, вход и модель рабочего процесса.'],
  'Bestätige die aktuelle Auswahl vor jeder Anfrage an den Agenten.': ['Confirm the current selection before every request to the agent.', 'Confirmez la sélection actuelle avant chaque demande à l’agent.', '每次向智能体发送请求前，请确认当前选择。', 'Подтверждайте текущее выделение перед каждым запросом к агенту.'],
  'Entferne lokale Anhänge aus der Auswahl für den Agenten.': ['Remove local attachments from the selection for the agent.', 'Retirez les pièces jointes locales de la sélection pour l’agent.', '请从发给智能体的选择中移除本地附件。', 'Уберите локальные вложения из выделения для агента.'],
  // Access changed meanwhile
  'Teamkonto oder Whiteboard geändert. Prüfe die Auswahl erneut.': ['The team account or whiteboard has changed. Check the selection again.', 'Le compte d’équipe ou le tableau blanc a changé. Vérifiez de nouveau la sélection.', '团队账号或白板已更改。请重新检查所选内容。', 'Аккаунт команды или холст изменились. Проверьте выделение ещё раз.'],
  'Das Teamkonto oder der Projektzugriff hat sich geändert.': ['The team account or project access has changed.', 'Le compte d’équipe ou l’accès au projet a changé.', '团队账号或项目访问权限已更改。', 'Аккаунт команды или доступ к проекту изменились.'],
  'Das Managerprofil oder der Teamzugriff hat sich geändert. Prüfe die Auswahl erneut.': ['The manager profile or team access has changed. Check the selection again.', 'Le profil du gestionnaire ou l’accès à l’équipe a changé. Vérifiez de nouveau la sélection.', '管理器配置或团队访问权限已更改。请重新检查所选内容。', 'Профиль менеджера или доступ к команде изменились. Проверьте выделение ещё раз.'],
} as const satisfies Phrases;
