export const LANGUAGE_OPTIONS = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'ru', label: 'Русский' },
] as const;

export type LanguagePreference = typeof LANGUAGE_OPTIONS[number]['value'];

const locales: Record<LanguagePreference, string> = {
  de: 'de-DE', en: 'en-US', fr: 'fr-FR', 'zh-CN': 'zh-CN', ru: 'ru-RU',
};

export function languageLocale(language: LanguagePreference): string {
  return locales[language];
}

/** Integer counts in the navigation and project picker. */
const russianPlurals = new Intl.PluralRules('ru');
export function russianCountForm(n: number, one: string, few: string, many: string): string {
  const category = russianPlurals.select(n);
  return category === 'one' ? one : category === 'few' ? few : many;
}

export const LANGUAGE_STORAGE_KEY = 'branchloom:language';
export const LANGUAGE_CHOICE_EVENT = 'branchloom:language-choice';

type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;

// Older versions also saved the initial default. It may have been chosen deliberately.
export function storedLanguage(storage: Pick<LanguageStorage, 'getItem'> | null): LanguagePreference | undefined {
  const stored = storage?.getItem(LANGUAGE_STORAGE_KEY);
  return LANGUAGE_OPTIONS.find(option => option.value === stored)?.value;
}

export function readLanguagePreference(storage: Pick<LanguageStorage, 'getItem'> | null): LanguagePreference {
  try {
    return storedLanguage(storage) ?? 'de';
  } catch {
    return 'de';
  }
}

export function writeLanguagePreference(storage: Pick<LanguageStorage, 'setItem'> | null, language: LanguagePreference): void {
  try {
    storage?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Keep the choice for this session when browser storage is unavailable.
  }
}

export function currentLanguage(): LanguagePreference {
  if (typeof window === 'undefined') return 'de';
  try { return readLanguagePreference(window.localStorage); } catch { return 'de'; }
}

export function persistLanguage(language: LanguagePreference): void {
  if (typeof window === 'undefined') return;
  try { writeLanguagePreference(window.localStorage, language); } catch { /* Browser storage may be blocked. */ }
  // Selecting the current default also counts as a choice, even without a React state change.
  window.dispatchEvent(new Event(LANGUAGE_CHOICE_EVENT));
}

const copy = {
  de: {
    projects: 'Projekte', project: 'Projekt', projectActions: 'Projektoptionen', addFolder: 'Codeordner hinzufügen', chooseFolder: 'Codeordner auswählen',
    importPackage: 'Branchloom-Paket (.json) importieren', exportProject: 'Projekt sichern', openTeam: 'Team öffnen',
    searchProject: 'Projekt durchsuchen', searchShort: 'Suchen', searchPlaceholder: 'Projekt durchsuchen…', projectConversation: 'Projektgespräch öffnen',
    refresh: 'Aktualisieren', settings: 'Einstellungen', start: 'Start',
    pauseProject: 'Sicher anhalten', resumeProject: 'Projekt fortsetzen', pauseRequested: 'Anhalten angefordert',
    lightMode: 'Helles Design aktivieren', darkMode: 'Dunkles Design aktivieren',
    loadingProjects: 'Projekte werden geladen…', loadingWorkspace: 'Workspace wird geladen…',
    firstRunTitle: 'Wie möchtest du starten?',
    firstRunText: 'Öffne den Ordner deiner App oder Website. Mit einem Einladungscode kannst du auch ohne eigenen Ordner einem Team beitreten.',
    redeemInvitation: 'Einladung einlösen',
    firstRunDetail: 'Im eigenen Projekt planst du Aufgaben, startest einen Coding-Agenten und prüfst seine Änderungen vor der Übernahme. Für parallele Läufe in getrennten Arbeitskopien brauchst du ein Git-Repository.',
    firstRunImport: 'Vorhandenes Branchloom-Paket importieren',
    folderHelp: 'Wähle einen vorhandenen Ordner mit deiner App oder Website. Branchloom kopiert und verändert beim Hinzufügen keine Dateien.',
    projectName: 'Projektname', projectNamePlaceholder: 'Mein Projekt',
    agentFolderHelp: 'Agenten dürfen später in diesem Ordner Dateien ändern, aber erst wenn du einen Lauf ausdrücklich startest. Für getrennte Git-Arbeitskopien muss der Ordner ein Git-Repository sein.',
    cancel: 'Abbrechen', connectProject: 'Projekt verbinden', close: 'Schließen',
    backToStart: 'Zurück zum Start',
    language: 'Sprache', languageHint: 'Die Auswahl gilt auf diesem Gerät. Weitere Projektansichten werden noch übersetzt.',
    projectPermissions: 'Freigaben für {project}. Änderungen gelten nur für dieses Projekt.',
    projectPermissionsTitle: 'Projektberechtigungen',
  },
  en: {
    projects: 'Projects', project: 'Project', projectActions: 'Project options', addFolder: 'Add code folder', chooseFolder: 'Choose code folder',
    importPackage: 'Import Branchloom package (.json)', exportProject: 'Back up project', openTeam: 'Open team',
    searchProject: 'Search project', searchShort: 'Search', searchPlaceholder: 'Search project…', projectConversation: 'Open project chat',
    refresh: 'Refresh', settings: 'Settings', start: 'Start',
    pauseProject: 'Pause safely', resumeProject: 'Resume project', pauseRequested: 'Pause requested',
    lightMode: 'Switch to light theme', darkMode: 'Switch to dark theme',
    loadingProjects: 'Loading projects…', loadingWorkspace: 'Loading workspace…',
    firstRunTitle: 'How would you like to start?',
    firstRunText: 'Open the folder containing your app or website. With an invitation code, you can join a team without a local folder.',
    redeemInvitation: 'Redeem invitation',
    firstRunDetail: 'In your own project, you can plan tasks, run a coding agent and review its changes before merging them. Parallel runs in separate working copies require a Git repository.',
    firstRunImport: 'Import an existing Branchloom package',
    folderHelp: 'Choose an existing folder containing your app or website. Branchloom does not copy or change files when adding it.',
    projectName: 'Project name', projectNamePlaceholder: 'My project',
    agentFolderHelp: 'Agents may change files in this folder later, but only after you explicitly start a run. Separate Git working copies require a Git repository.',
    cancel: 'Cancel', connectProject: 'Connect project', close: 'Close',
    backToStart: 'Back to start',
    language: 'Language', languageHint: 'This preference applies on this device. Other project views are still being translated.',
    projectPermissions: 'Permissions for {project}. Changes apply to this project only.',
    projectPermissionsTitle: 'Project permissions',
  },
  fr: {
    projects: 'Projets', project: 'Projet', projectActions: 'Options du projet', addFolder: 'Ajouter un dossier de code', chooseFolder: 'Choisir un dossier de code',
    importPackage: 'Importer un paquet Branchloom (.json)', exportProject: 'Sauvegarder le projet', openTeam: 'Ouvrir l’équipe',
    searchProject: 'Rechercher dans le projet', searchShort: 'Rechercher', searchPlaceholder: 'Rechercher dans le projet…', projectConversation: 'Ouvrir la discussion du projet',
    refresh: 'Actualiser', settings: 'Paramètres', start: 'Accueil',
    pauseProject: 'Suspendre en toute sécurité', resumeProject: 'Reprendre le projet', pauseRequested: 'Pause demandée',
    lightMode: 'Activer le thème clair', darkMode: 'Activer le thème sombre',
    loadingProjects: 'Chargement des projets…', loadingWorkspace: 'Chargement de l’espace de travail…',
    firstRunTitle: 'Comment souhaitez-vous commencer ?',
    firstRunText: 'Ouvrez le dossier de votre application ou de votre site web. Avec un code d’invitation, vous pouvez aussi rejoindre une équipe sans dossier local.',
    redeemInvitation: 'Utiliser un code d’invitation',
    firstRunDetail: 'Dans votre projet, vous pouvez planifier des tâches, lancer un agent de programmation et vérifier ses modifications avant de les intégrer. Les exécutions parallèles dans des copies de travail distinctes nécessitent un dépôt Git.',
    firstRunImport: 'Importer un paquet Branchloom existant',
    folderHelp: 'Choisissez le dossier de votre application ou de votre site web. Branchloom ne copie et ne modifie aucun fichier lors de l’ajout.',
    projectName: 'Nom du projet', projectNamePlaceholder: 'Mon projet',
    agentFolderHelp: 'Les agents ne peuvent modifier les fichiers de ce dossier qu’après un lancement explicite de votre part. Des copies de travail Git distinctes nécessitent un dépôt Git.',
    cancel: 'Annuler', connectProject: 'Connecter le projet', close: 'Fermer',
    backToStart: 'Retour à l’accueil',
    language: 'Langue', languageHint: 'Ce réglage s’applique à cet appareil. La traduction des autres vues du projet est en cours.',
    projectPermissions: 'Autorisations pour {project}. Les modifications s’appliquent uniquement à ce projet.',
    projectPermissionsTitle: 'Autorisations du projet',
  },
  'zh-CN': {
    projects: '项目', project: '项目', projectActions: '项目选项', addFolder: '添加代码文件夹', chooseFolder: '选择代码文件夹',
    importPackage: '导入 Branchloom 项目包 (.json)', exportProject: '备份项目', openTeam: '打开团队',
    searchProject: '搜索项目', searchShort: '搜索', searchPlaceholder: '搜索项目…', projectConversation: '打开项目聊天',
    refresh: '刷新', settings: '设置', start: '首页',
    pauseProject: '安全暂停', resumeProject: '恢复项目', pauseRequested: '已请求暂停',
    lightMode: '切换到浅色主题', darkMode: '切换到深色主题',
    loadingProjects: '正在加载项目…', loadingWorkspace: '正在加载工作区…',
    firstRunTitle: '你想如何开始？',
    firstRunText: '打开应用或网站所在的文件夹。即使没有本地文件夹，也可以使用邀请码加入团队。',
    redeemInvitation: '使用邀请码',
    firstRunDetail: '在自己的项目中，你可以规划任务、启动编程智能体，并在合并前审查它所做的更改。要在不同的工作副本中并行运行任务，需要使用 Git 仓库。',
    firstRunImport: '导入已有的 Branchloom 项目包',
    folderHelp: '选择应用或网站所在的现有文件夹。添加时，Branchloom 不会复制或更改任何文件。',
    projectName: '项目名称', projectNamePlaceholder: '我的项目',
    agentFolderHelp: '只有在你明确启动任务后，智能体才能修改此文件夹中的文件。要使用独立的 Git 工作副本，该文件夹必须是 Git 仓库。',
    cancel: '取消', connectProject: '连接项目', close: '关闭',
    backToStart: '返回首页',
    language: '语言', languageHint: '此语言设置仅适用于本设备。其他项目视图仍在翻译中。',
    projectPermissions: '{project} 的权限。更改仅适用于此项目。',
    projectPermissionsTitle: '项目权限',
  },
  ru: {
    projects: 'Проекты', project: 'Проект', projectActions: 'Параметры проекта', addFolder: 'Добавить папку с кодом', chooseFolder: 'Выбрать папку с кодом',
    importPackage: 'Импортировать пакет Branchloom (.json)', exportProject: 'Создать резервную копию проекта', openTeam: 'Открыть команду',
    searchProject: 'Поиск по проекту', searchShort: 'Поиск', searchPlaceholder: 'Поиск по проекту…', projectConversation: 'Открыть чат проекта',
    refresh: 'Обновить', settings: 'Настройки', start: 'Главная',
    pauseProject: 'Безопасная пауза', resumeProject: 'Возобновить проект', pauseRequested: 'Запрошена пауза',
    lightMode: 'Включить светлую тему', darkMode: 'Включить тёмную тему',
    loadingProjects: 'Загрузка проектов…', loadingWorkspace: 'Загрузка рабочего пространства…',
    firstRunTitle: 'С чего хотите начать?',
    firstRunText: 'Откройте папку приложения или сайта. По коду приглашения можно присоединиться к команде даже без локальной папки.',
    redeemInvitation: 'Ввести код приглашения',
    firstRunDetail: 'В своём проекте вы можете планировать задачи, запускать агента для работы с кодом и проверять его изменения перед слиянием. Для параллельной работы в отдельных рабочих копиях нужен репозиторий Git.',
    firstRunImport: 'Импортировать существующий пакет Branchloom',
    folderHelp: 'Выберите существующую папку приложения или сайта. При добавлении папки Branchloom не копирует и не изменяет файлы.',
    projectName: 'Название проекта', projectNamePlaceholder: 'Мой проект',
    agentFolderHelp: 'Агенты смогут менять файлы в этой папке только после того, как вы явно запустите задачу. Для отдельных рабочих копий Git папка должна быть репозиторием Git.',
    cancel: 'Отмена', connectProject: 'Подключить проект', close: 'Закрыть',
    backToStart: 'На главную',
    language: 'Язык', languageHint: 'Выбор действует на этом устройстве. Перевод остальных разделов проекта продолжается.',
    projectPermissions: 'Права доступа к проекту «{project}». Изменения относятся только к этому проекту.',
    projectPermissionsTitle: 'Права доступа к проекту',
  },
} as const;

export type LanguageKey = keyof typeof copy.de;

export function languageText(language: LanguagePreference, key: LanguageKey): string {
  return copy[language][key];
}

export const shellText = {
  de: {
    teamUnavailable: 'Das Team ist nicht verfügbar. Bitte den Projektzugang prüfen.',
    accessRevoked: 'Dieses Projekt ist nicht mehr für dich freigegeben.',
    teamAccessEnded: (team?: string) => team ? `Du hast keinen Zugang mehr zum Team „${team}“. Frag den Owner nach einer neuen Einladung.` : 'Du hast keinen Zugang mehr zu diesem Team. Frag den Owner nach einer neuen Einladung.',
    projectUnavailable: 'Projekt nicht verfügbar',
    teamProjectUnavailable: 'Das Teamprojekt ist nicht verfügbar. Bitte den Projektzugang prüfen.',
    desktopOffline: 'Die Desktop-Verbindung ist nicht verfügbar. Bitte Branchloom als App starten.',
    missingProject: 'Das Projekt dieses Inbox-Eintrags ist nicht mehr vorhanden.',
    missingSession: 'Der Quellverlauf ist in diesem Projekt nicht mehr vorhanden.',
    acknowledgeSession: 'Hast du den gespeicherten Verlauf und die betroffenen Projektdateien geprüft? Das Quittieren startet keinen Agenten und löst einen pausierten Workflow nicht auf.',
    packageSaved: (file: string) => `Projektpaket gespeichert: ${file}`,
    imported: (name: string) => `Projekt „${name}“ wurde importiert. Agenten und Warteschlange bleiben ausgeschaltet.`,
    loadingProject: 'Projekt wird geladen…',
    calendarView: 'Kalenderansicht',
    events: 'Termine',
    tasksAndRuns: 'Aufgaben und Läufe',
    teamMemory: 'Team-Memory',
    backToDraft: 'Zur Aufgabenklärung zurück',
    loadingView: (name: string) => `${name} wird geladen…`,
    sharedProjects: 'Freigegebene Projekte',
    selectShared: 'Wähle oben ein Projekt aus, um sein Board zu öffnen.',
    ctrl: 'Strg',
    paused: 'Projekt angehalten',
    finishing: (n: number) => `${n} laufende ${n === 1 ? 'Arbeit' : 'Arbeiten'} beenden sich noch`,
    agent: 'Agent',
    memberAgent: 'Mitglieder-Agent',
    integrationTest: 'Integrationstest',
    integration: 'Integration',
    resumeHint: 'Queue und Workflows bleiben pausiert. Fortsetzen startet keinen Lauf automatisch.',
    dismissError: 'Fehler schließen',
    dismissNotice: 'Hinweis schließen',
    loadingChat: 'Projektgespräch wird geladen…',
    loadingTeamChat: 'Teamgespräch wird geladen…',
    noColumn: 'Dieses Projekt hat keine Boardspalte.',
    becameShared: 'Das Projekt wird jetzt geteilt. Öffne das Projekt erneut, um die Vorschau fürs Team zu prüfen.',
  },
  en: {
    teamUnavailable: 'The team is unavailable. Check your project access.',
    accessRevoked: 'You no longer have access to this project.',
    teamAccessEnded: (team?: string) => team ? `You no longer have access to the team “${team}”. Ask the owner for a new invitation.` : 'You no longer have access to this team. Ask the owner for a new invitation.',
    projectUnavailable: 'Project unavailable',
    teamProjectUnavailable: 'The team project is unavailable. Check your project access.',
    desktopOffline: 'The desktop connection is unavailable. Open the Branchloom desktop app.',
    missingProject: 'The project for this inbox item no longer exists.',
    missingSession: 'The original session is no longer available in this project.',
    acknowledgeSession: 'Have you reviewed the saved session and the affected project files? Acknowledging this does not start an agent or resume a paused workflow.',
    packageSaved: (file: string) => `Project package saved: ${file}`,
    imported: (name: string) => `Project “${name}” imported. Agents and the queue remain disabled.`,
    loadingProject: 'Loading project…',
    calendarView: 'Calendar view',
    events: 'Events',
    tasksAndRuns: 'Tasks and runs',
    teamMemory: 'Team memory',
    backToDraft: 'Back to task preparation',
    loadingView: (name: string) => `${name} is loading…`,
    sharedProjects: 'Shared projects',
    selectShared: 'Choose a project from the project menu to open its board.',
    ctrl: 'Ctrl',
    paused: 'Project paused',
    finishing: (n: number) => `${n} ${n === 1 ? 'task is' : 'tasks are'} still finishing`,
    agent: 'Agent',
    memberAgent: 'Member agent',
    integrationTest: 'Integration test',
    integration: 'Integration',
    resumeHint: 'The queue and workflows stay paused. Resuming the project does not start any runs automatically.',
    dismissError: 'Dismiss error',
    dismissNotice: 'Dismiss notice',
    loadingChat: 'Loading project chat…',
    loadingTeamChat: 'Loading team chat…',
    noColumn: 'This project has no board columns.',
    becameShared: 'The project is now shared. Reopen it to check the team preview.',
  },
  fr: {
    teamUnavailable: 'L’équipe est indisponible. Vérifiez votre accès au projet.',
    accessRevoked: 'Vous n’avez plus accès à ce projet.',
    teamAccessEnded: (team?: string) => team ? `Vous n’avez plus accès à l’équipe « ${team} ». Demandez une nouvelle invitation au propriétaire.` : 'Vous n’avez plus accès à cette équipe. Demandez une nouvelle invitation au propriétaire.',
    projectUnavailable: 'Projet indisponible',
    teamProjectUnavailable: 'Le projet d’équipe est indisponible. Vérifiez vos droits d’accès.',
    desktopOffline: 'La connexion à l’application de bureau est indisponible. Ouvrez Branchloom sur votre ordinateur.',
    missingProject: 'Le projet associé à cet élément de la boîte de réception n’existe plus.',
    missingSession: 'La session d’origine n’est plus disponible dans ce projet.',
    acknowledgeSession: 'Avez-vous vérifié la session enregistrée et les fichiers du projet concernés ? Cette confirmation ne lance aucun agent et ne reprend aucun flux de travail en pause.',
    packageSaved: (file: string) => `Paquet du projet enregistré : ${file}`,
    imported: (name: string) => `Projet « ${name} » importé. Les agents et la file d’attente restent désactivés.`,
    loadingProject: 'Chargement du projet…',
    calendarView: 'Vue du calendrier',
    events: 'Événements',
    tasksAndRuns: 'Tâches et exécutions',
    teamMemory: 'Mémoire d’équipe',
    backToDraft: 'Retour à la préparation de la tâche',
    loadingView: (name: string) => `Chargement de la vue « ${name} »…`,
    sharedProjects: 'Projets partagés',
    selectShared: 'Sélectionnez un projet dans le menu des projets pour ouvrir son tableau.',
    ctrl: 'Ctrl',
    paused: 'Projet en pause',
    finishing: (n: number) => `${n} ${n > 1 ? 'tâches se terminent' : 'tâche se termine'}`,
    agent: 'Agent',
    memberAgent: 'Agent d’un membre',
    integrationTest: 'Test d’intégration',
    integration: 'Intégration',
    resumeHint: 'La file d’attente et les flux de travail restent en pause. La reprise du projet ne lance aucune exécution automatiquement.',
    dismissError: 'Fermer le message d’erreur',
    dismissNotice: 'Fermer la notification',
    loadingChat: 'Chargement de la discussion du projet…',
    loadingTeamChat: 'Chargement de la discussion d’équipe…',
    noColumn: 'Le tableau de ce projet ne contient aucune colonne.',
    becameShared: 'Le projet est désormais partagé. Rouvrez-le pour vérifier l’aperçu destiné à l’équipe.',
  },
  'zh-CN': {
    teamUnavailable: '团队不可用。请检查你的项目访问权限。',
    accessRevoked: '你已无权访问此项目。',
    teamAccessEnded: (team?: string) => team ? `你已无权访问团队“${team}”。请向所有者索取新的邀请。` : '你已无权访问此团队。请向所有者索取新的邀请。',
    projectUnavailable: '项目不可用',
    teamProjectUnavailable: '团队项目不可用。请检查你的项目访问权限。',
    desktopOffline: '无法连接到桌面应用。请启动 Branchloom 桌面应用。',
    missingProject: '此收件箱条目所属的项目已不存在。',
    missingSession: '此项目中已找不到原始会话。',
    acknowledgeSession: '你是否已检查保存的会话记录和受影响的项目文件？确认不会启动智能体，也不会恢复已暂停的工作流。',
    packageSaved: (file: string) => `项目包已保存：${file}`,
    imported: (name: string) => `已导入项目“${name}”。智能体和队列仍处于关闭状态。`,
    loadingProject: '正在加载项目…',
    calendarView: '日历视图',
    events: '日程',
    tasksAndRuns: '任务与运行记录',
    teamMemory: '团队记忆',
    backToDraft: '返回任务准备',
    loadingView: (name: string) => `正在加载“${name}”…`,
    sharedProjects: '共享项目',
    selectShared: '在项目菜单中选择一个项目以打开其看板。',
    ctrl: 'Ctrl',
    paused: '项目已暂停',
    finishing: (n: number) => `正在等待 ${n} 项任务完成`,
    agent: '智能体',
    memberAgent: '成员的智能体',
    integrationTest: '集成测试',
    integration: '集成',
    resumeHint: '队列和工作流将保持暂停。恢复项目不会自动启动任何任务。',
    dismissError: '关闭错误消息',
    dismissNotice: '关闭通知',
    loadingChat: '正在加载项目聊天…',
    loadingTeamChat: '正在加载团队聊天…',
    noColumn: '此项目的看板没有列。',
    becameShared: '此项目现已共享。请重新打开项目以检查团队预览。',
  },
  ru: {
    teamUnavailable: 'Команда недоступна. Проверьте права доступа к проекту.',
    accessRevoked: 'У вас больше нет доступа к этому проекту.',
    teamAccessEnded: (team?: string) => team ? `У вас больше нет доступа к команде «${team}». Попросите у владельца новое приглашение.` : 'У вас больше нет доступа к этой команде. Попросите у владельца новое приглашение.',
    projectUnavailable: 'Проект недоступен',
    teamProjectUnavailable: 'Проект команды недоступен. Проверьте права доступа к проекту.',
    desktopOffline: 'Нет подключения к настольному приложению. Запустите Branchloom на компьютере.',
    missingProject: 'Проект для этого входящего сообщения больше не существует.',
    missingSession: 'Исходный сеанс в этом проекте больше недоступен.',
    acknowledgeSession: 'Вы проверили сохранённую историю и затронутые файлы проекта? Подтверждение не запускает агента и не возобновляет приостановленный процесс.',
    packageSaved: (file: string) => `Пакет проекта сохранён: ${file}`,
    imported: (name: string) => `Проект «${name}» импортирован. Агенты и очередь остаются отключёнными.`,
    loadingProject: 'Загрузка проекта…',
    calendarView: 'Вид календаря',
    events: 'События',
    tasksAndRuns: 'Задачи и запуски',
    teamMemory: 'Память команды',
    backToDraft: 'Вернуться к подготовке задачи',
    loadingView: (name: string) => `Загрузка раздела «${name}»…`,
    sharedProjects: 'Общие проекты',
    selectShared: 'Выберите проект в меню проектов, чтобы открыть его доску.',
    ctrl: 'Ctrl',
    paused: 'Проект приостановлен',
    finishing: (n: number) => `Осталось дождаться завершения задач: ${n}`,
    agent: 'Агент',
    memberAgent: 'Агент участника',
    integrationTest: 'Интеграционный тест',
    integration: 'Интеграция',
    resumeHint: 'Очередь и процессы остаются на паузе. Возобновление проекта не запускает задачи автоматически.',
    dismissError: 'Закрыть сообщение об ошибке',
    dismissNotice: 'Закрыть уведомление',
    loadingChat: 'Загрузка чата проекта…',
    loadingTeamChat: 'Загрузка чата команды…',
    noColumn: 'На доске проекта нет столбцов.',
    becameShared: 'Теперь проект доступен команде. Снова откройте его, чтобы проверить предварительный просмотр для команды.',
  },
};
