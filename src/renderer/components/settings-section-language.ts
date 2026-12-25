import type { LanguagePreference } from '../language';
import type { SettingsSection } from './ProjectSettingsView';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
/** The same name stands in the list on the left, above the opened section and in the search. */
const sections: Record<SettingsSection, ReturnType<typeof line>> = {
  app: line('Darstellung & Sprache', 'Appearance & language', 'Apparence et langue', '外观和语言', 'Вид и язык'),
  board: line('Board', 'Board', 'Tableau', '看板', 'Доска'),
  runs: line('Agentenläufe', 'Agent runs', 'Exécutions d’agents', '智能体运行', 'Запуски агентов'),
  changes: line('Änderungen', 'Changes', 'Modifications', '更改', 'Изменения'),
  terminal: line('Terminal', 'Terminal', 'Terminal', '终端', 'Терминал'),
  notices: line('Mitteilungen', 'Notifications', 'Notifications', '通知', 'Уведомления'),
  shortcuts: line('Tastenkürzel', 'Shortcuts', 'Raccourcis', '快捷键', 'Сочетания клавиш'),
  voice: line('Spracheingabe', 'Voice input', 'Saisie vocale', '语音输入', 'Голосовой ввод'),
  // Versions and updates stand here together with everything else about the app itself.
  updates: line('Info', 'About', 'À propos', '关于', 'О программе'),
  rights: line('Rechte', 'Permissions', 'Droits', '权限', 'Права'),
  checks: line('Prüfungen', 'Checks', 'Contrôles', '检查', 'Проверки'),
  git: line('Git', 'Git', 'Git', 'Git', 'Git'),
  prompts: line('Prompts', 'Prompts', 'Prompts', '提问模板', 'Промпты'),
  agents: line('Agenten', 'Agents', 'Agents', '智能体', 'Агенты'),
  workflows: line('Workflows', 'Workflows', 'Flux de travail', '工作流', 'Процессы'),
  browser: line('Browserzugriff', 'Browser access', 'Accès au navigateur', '浏览器访问', 'Доступ к браузеру'),
  team: line('Teilen & Team', 'Sharing & team', 'Partage et équipe', '共享和团队', 'Доступ и команда'),
};
export const sectionName = (section: SettingsSection, language: LanguagePreference) => sections[section][language];

const texts = {
  groupProject: line('Projekt', 'Project', 'Projet', '项目', 'Проект'),
  groupDevice: line('Dieses Gerät', 'This device', 'Cet appareil', '此设备', 'Это устройство'),
  groupApp: line('Branchloom', 'Branchloom', 'Branchloom', 'Branchloom', 'Branchloom'),
  promptPlaces: line('Du findest sie im Board und in der Kopfzeile unter „Prompts“.', 'You find them on the board and in the top bar under “Prompts”.',
    'Vous les trouvez dans le tableau et dans la barre du haut sous « Prompts ».', '可在看板和顶部栏的“快捷提问”中找到它们。', 'Они есть на доске и в верхней панели в разделе «Промпты».'),
  noPrompts: line('Noch keine eigenen Prompts. Lege den ersten unter „Prompts verwalten“ an.', 'No prompts of your own yet. Add the first one under “Manage prompts”.',
    'Aucun prompt personnel pour l’instant. Ajoutez le premier sous « Gérer les prompts ».', '还没有自己的提问模板。可在“管理提问”中添加第一个。', 'Своих промптов пока нет. Добавьте первый в «Управлять промптами».'),
  archivedPrompts: line('Dieses Projekt ist archiviert.', 'This project is archived.', 'Ce projet est archivé.', '此项目已归档。', 'Этот проект в архиве.'),
  teamPrompts: line('Für alle Mitglieder. Neue Vorschläge gibt der Teaminhaber frei.', 'For all members. The team owner approves new suggestions.',
    'Pour tous les membres. Le propriétaire de l’équipe valide les nouvelles propositions.', '供所有成员使用。新的建议由团队所有者批准。', 'Для всех участников. Новые предложения одобряет владелец команды.'),
  noTeamPrompts: line('Das Team hat noch keine Prompts freigegeben.', 'The team has not published any prompts yet.', 'L’équipe n’a encore publié aucun prompt.', '团队尚未发布提问模板。', 'Команда ещё не опубликовала промпты.'),

  diffTitle: line('Vergleich von Dateien', 'Comparing files', 'Comparaison des fichiers', '文件对比', 'Сравнение файлов'),
  diffHint: line('Gilt überall, wo du geänderten Code ansiehst. Die Schalter über einem Vergleich ändern dieselben Werte.',
    'Applies wherever you look at changed code. The switches above a comparison change the same values.',
    'S’applique partout où vous consultez du code modifié. Les options au-dessus d’une comparaison changent les mêmes valeurs.',
    '适用于所有查看代码更改的地方。对比上方的开关会更改相同的值。',
    'Действует везде, где вы смотрите изменённый код. Переключатели над сравнением меняют те же значения.'),
  splitHint: line('In schmalen Fenstern steht alles untereinander.', 'Narrow windows always show it inline.', 'Dans une fenêtre étroite, tout s’affiche dans le texte.', '窗口较窄时始终以行内方式显示。', 'В узком окне всё показано в тексте.'),
  foldHint: line('Zeigt nur die Zeilen rund um eine Änderung. Den Rest klappst du auf.', 'Shows only the lines around a change. You can unfold the rest.',
    'N’affiche que les lignes autour d’une modification. Le reste se déplie.', '只显示更改附近的行，其余部分可以展开。', 'Показывает только строки рядом с изменением. Остальное можно развернуть.'),
  wrapHint: line('Lange Zeilen brechen um, statt nach rechts zu laufen.', 'Long lines wrap instead of running off to the right.', 'Les longues lignes passent à la ligne au lieu de dépasser à droite.', '长行自动换行，而不是向右延伸。', 'Длинные строки переносятся, а не уходят вправо.'),
  fileList: line('Dateien anzeigen als', 'Show files as', 'Afficher les fichiers en', '文件显示方式', 'Показывать файлы как'),

  runsTogether: line('Gleichzeitig arbeiten', 'Working at the same time', 'Travail en parallèle', '同时工作', 'Одновременная работа'),
  runsWaiting: line('Wenn ein Agent wartet', 'When an agent is waiting', 'Quand un agent attend', '智能体等待时', 'Когда агент ждёт'),
  keepAwake: line('Computer wach halten, solange Agenten arbeiten', 'Keep the computer awake while agents work', 'Garder l’ordinateur éveillé pendant le travail des agents', '智能体工作时保持电脑唤醒', 'Не давать компьютеру уснуть, пока работают агенты'),
  keepAwakeHint: line('Der Bildschirm darf ausgehen. Klappst du den Laptop zu, schläft er trotzdem ein.', 'The display may switch off. Closing the lid of a laptop still puts it to sleep.',
    'L’écran peut s’éteindre. Fermer un ordinateur portable le met quand même en veille.', '屏幕仍可关闭。合上笔记本电脑盖子时仍会进入睡眠。', 'Экран может погаснуть. Если закрыть крышку ноутбука, он всё равно уснёт.'),
  agentsTitle: line('Agentenprofile', 'Agent profiles', 'Profils d’agent', '智能体配置', 'Профили агентов'),
  agentsHint: line('Ausgeschaltete Profile stehen beim Start und in Workflows nicht mehr zur Wahl. Laufende Arbeit geht weiter.',
    'Profiles that are off can no longer be chosen for a run or a workflow. Running work continues.',
    'Les profils désactivés ne sont plus proposés au lancement ni dans les flux de travail. Le travail en cours continue.',
    '已关闭的配置不能再用于启动或工作流。正在进行的工作会继续。',
    'Выключенные профили нельзя выбрать для запуска и процессов. Текущая работа продолжается.'),
  agentsLoading: line('Profile werden geladen.', 'Loading profiles.', 'Chargement des profils.', '正在加载配置。', 'Профили загружаются.'),
  agentsUnread: line('Die Profile sind gerade nicht lesbar.', 'The profiles cannot be read right now.', 'Les profils sont illisibles pour le moment.', '暂时无法读取配置。', 'Профили сейчас недоступны.'),
  noAgents: line('Noch kein Profil angelegt.', 'No profile yet.', 'Aucun profil pour l’instant.', '尚无配置。', 'Профилей пока нет.'),
  saveFailed: line('Die Auswahl wurde nicht gespeichert.', 'The choice was not saved.', 'Le choix n’a pas été enregistré.', '选择未保存。', 'Выбор не сохранён.'),
};
export type SettingsSectionText = keyof typeof texts;
export const settingsSectionText = (language: LanguagePreference) => (key: SettingsSectionText) => texts[key][language];
