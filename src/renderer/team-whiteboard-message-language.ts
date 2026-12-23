import type { Phrases } from './phrase-book';

/** What the main process reports in German only about the team whiteboard: English, French, Chinese, Russian. */
export const teamWhiteboardMessages = {
  // Codex as workflow agent
  'Wähle in den Einstellungen einen Codex-Workflow-Agenten.': ['Choose a Codex workflow agent in the settings.', 'Choisissez un agent de workflow Codex dans les réglages.', '请在设置中选择 Codex 工作流智能体。', 'Выберите в настройках агента рабочего процесса Codex.'],
  'Wähle ein aktives Codex-Standardprofil ohne eigene Startoptionen.': ['Choose an active default Codex profile without custom start options.', 'Choisissez un profil Codex standard actif, sans options de démarrage personnalisées.', '请选择未自定义启动选项且已启用的 Codex 默认配置。', 'Выберите активный стандартный профиль Codex без собственных параметров запуска.'],
  'Codex konnte die Auswahl nicht beantworten. Prüfe CLI, Anmeldung und Workflow-Modell.': ['Codex could not answer for this selection. Check the CLI, sign-in and workflow model.', 'Codex n’a pas pu répondre sur cette sélection. Vérifiez la CLI, la connexion et le modèle de workflow.', 'Codex 无法就所选内容作答。请检查 CLI、登录状态和工作流模型。', 'Codex не смог ответить по этому выделению. Проверьте CLI, вход и модель рабочего процесса.'],
  'Bestätige die aktuelle Auswahl vor jeder Anfrage an Codex.': ['Confirm the current selection before every request to Codex.', 'Confirmez la sélection actuelle avant chaque demande à Codex.', '每次向 Codex 发送请求前，请确认当前选择。', 'Подтверждайте текущее выделение перед каждым запросом к Codex.'],
  'Entferne lokale Anhänge aus der Auswahl für Codex.': ['Remove local attachments from the selection for Codex.', 'Retirez les pièces jointes locales de la sélection pour Codex.', '请从发给 Codex 的选择中移除本地附件。', 'Уберите локальные вложения из выделения для Codex.'],
  // Access changed meanwhile
  'Teamkonto oder Whiteboard geändert. Prüfe die Auswahl erneut.': ['The team account or whiteboard has changed. Check the selection again.', 'Le compte d’équipe ou le tableau blanc a changé. Vérifiez de nouveau la sélection.', '团队账号或白板已更改。请重新检查所选内容。', 'Аккаунт команды или доска изменились. Проверьте выделение ещё раз.'],
  'Das Teamkonto oder der Projektzugriff hat sich geändert.': ['The team account or project access has changed.', 'Le compte d’équipe ou l’accès au projet a changé.', '团队账号或项目访问权限已更改。', 'Аккаунт команды или доступ к проекту изменились.'],
  'Das Managerprofil oder der Teamzugriff hat sich geändert. Prüfe die Auswahl erneut.': ['The manager profile or team access has changed. Check the selection again.', 'Le profil du gestionnaire ou l’accès à l’équipe a changé. Vérifiez de nouveau la sélection.', '管理器配置或团队访问权限已更改。请重新检查所选内容。', 'Профиль менеджера или доступ к команде изменились. Проверьте выделение ещё раз.'],
} as const satisfies Phrases;
