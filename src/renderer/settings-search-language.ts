import type { LanguagePreference } from './language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
/** The way back from an interface language the person cannot read. */
const anyLanguage = ' Sprache language langue 语言 язык Deutsch English Français 中文 Русский';

/** Settings without a shared label elsewhere. */
export const settingTitles = {
  agents: line('Agentenprofile und Modelle', 'Agent profiles and models', 'Profils et modèles des agents', '智能体配置和模型', 'Профили и модели агентов'),
  workflows: line('Workflow-Regeln und Warteschlange', 'Workflow rules and queue', 'Règles des flux de travail et file', '工作流规则和队列', 'Правила процессов и очередь'),
  effort: line('Modell und Denkstufe je Spalte', 'Model and reasoning effort per column', 'Modèle et effort de raisonnement par colonne', '每列的模型和推理强度', 'Модель и глубина рассуждений для столбца'),
  managerEffort: line('Modell und Denkstufe des Team-Managers', 'Team manager model and reasoning effort', 'Modèle et effort de raisonnement du gestionnaire d’équipe', '团队管理器的模型和推理强度', 'Модель и глубина рассуждений менеджера команды'),
  columns: line('Spalten: Name, Farbe und Reihenfolge', 'Columns: name, color and order', 'Colonnes : nom, couleur et ordre', '列：名称、颜色和顺序', 'Столбцы: название, цвет и порядок'),
  notifications: line('Mitteilungen und Erinnerungen', 'Notifications and reminders', 'Notifications et rappels', '通知和提醒', 'Уведомления и напоминания'),
  version: line('Version und Updates', 'Version and updates', 'Version et mises à jour', '版本和更新', 'Версия и обновления'),
  account: line('Profil, Bild und Teams', 'Profile, picture and teams', 'Profil, photo et équipes', '个人资料、头像和团队', 'Профиль, фото и команды'),
};

/** Everyday words people type for a setting. Titles are searched as well. */
export const settingWords = {
  theme: line('Darstellung Aussehen Erscheinungsbild Farbschema Farben hell dunkel Nachtmodus Dunkelmodus Betriebssystem Stein Nebel Umbra Schiefer Tinte', 'appearance look colors light dark mode night mode system stone mist umber slate ink', 'apparence couleurs clair mode sombre nuit système pierre brume ombre ardoise encre', '外观 颜色 浅色 深色 夜间模式 暗色 跟随系统', 'внешний вид оформление цвета светлая тёмная ночной режим система'),
  language: line('Oberflächensprache Anzeigesprache übersetzen' + anyLanguage, 'interface display translation' + anyLanguage, 'interface affichage traduction' + anyLanguage, '界面 显示 翻译' + anyLanguage, 'интерфейс перевод' + anyLanguage),
  performance: line('Leistung langsam ruckelt Bewegung Animation reduzieren Grafikbeschleunigung Hardwarebeschleunigung GPU flackern', 'performance slow reduce motion animation hardware acceleration graphics GPU flicker', 'performances lent réduire animations mouvement accélération matérielle graphique GPU scintille', '性能 卡顿 动画 动态效果 硬件加速 显卡 闪烁', 'производительность медленно движение анимация аппаратное ускорение графика мерцает'),
  shortcuts: line('Shortcut Hotkey Tastenkombination Tastenbelegung Tasten Tastatur belegen Strg', 'hotkey key binding keybindings keys keyboard Ctrl rebind', 'touches clavier combinaison Ctrl personnaliser', '键盘 按键 热键 组合键 自定义', 'горячие клавиши клавиатура комбинация Ctrl назначить'),
  dictation: line('Diktat diktieren Spracheingabe Mikrofon Aufnahme sprechen Transkription Sprache automatisch erkennen mehrsprachig', 'dictate voice input microphone recording speak transcription detect language automatically multilingual', 'dicter saisie vocale micro enregistrement parler transcription détecter langue automatiquement multilingue', '语音输入 麦克风 录音 说话 转写 自动识别语言 多语言', 'диктовать голосовой ввод микрофон запись говорить определять язык автоматически'),
  speechModel: line('Sprachmodell Whisper Parakeet X-ASR Chinesisch herunterladen Download offline Python Spracherkennung', 'speech model Whisper Parakeet X-ASR Chinese download offline Python voice recognition', 'modèle vocal Whisper Parakeet X-ASR chinois télécharger hors ligne Python', '语音模型 Whisper Parakeet X-ASR 中文 下载 离线 Python', 'модель речи Whisper Parakeet X-ASR китайский загрузить офлайн Python'),
  deviceRuns: line('gleichzeitig parallel Obergrenze Grenze Kapazität Auslastung Plätze Agenten Computer', 'parallel concurrent at the same time limit capacity slots computer load', 'parallèle simultané en même temps limite capacité places ordinateur', '同时 并行 上限 容量 位置 电脑', 'одновременно параллельно предел ограничение мест компьютер нагрузка'),
  answerPause: line('Pause pausieren Frage Antwort warten Wartezeit Minuten still Agent', 'pause question answer waiting time minutes silent agent', 'pause question réponse attente délai minutes silence agent', '暂停 问题 回答 等待 分钟', 'пауза вопрос ответ ожидание минуты агент'),
  limitContinue: line('Limit Tariflimit Nutzungslimit Wochenlimit Reset zurückgesetzt automatisch fortsetzen wiederaufnehmen Codex', 'limit usage limit rate limit weekly reset automatically resume continue Codex', 'limite utilisation hebdomadaire réinitialisation reprendre continuer automatiquement Codex', '上限 使用上限 每周 重置 自动 继续 恢复 Codex', 'лимит недельный сброс автоматически возобновить продолжить Codex'),
  questionJump: line('springen Sprung automatisch wechseln Frage Antwort Agent', 'jump switch automatically question answer agent', 'aller basculer automatiquement question réponse agent', '跳转 切换 自动 问题 回答', 'переход переключение автоматически вопрос ответ агент'),
  codexRights: line('Sandbox Vollzugriff voller Zugriff Berechtigungen Freigabe Bestätigung', 'sandbox full access approval rights', 'bac à sable accès complet droits validation', '沙盒 完全访问 授权 确认', 'песочница полный доступ разрешения подтверждение'),
  reviewRoute: line('Zielspalte Prüfung automatisch verschieben fertig', 'destination column automatic move finished', 'colonne de destination vérification déplacer automatique', '目标列 自动移动 完成', 'целевой столбец проверка автоматически переместить'),
  cardTest: line('Testprüfung Test-Agent Prüfer fehlende Tests Ursache npm Skript automatisch von selbst testen package.json fehlgeschlagen Freigabe', 'test agent reviewer missing tests cause npm script automatic by itself run tests package.json failed approval', 'agent de test vérificateur tests manquants cause script npm automatique exécuter tests package.json échec autorisation', '测试智能体 审核员 缺少测试 原因 npm 脚本 自动 运行测试 package.json 失败 批准', 'агент тестов проверяющий недостающие тесты причина скрипт npm сам автоматически запуск тестов package.json ошибка разрешение'),
  designCheck: line('Gestaltung Oberfläche Prüfer Wer prüft Design-Agent Vorschlag von selbst automatisch nachbessern am Tag 3D-Modell Dateien Ordner Vorschau Seite aufrufen Fenstergröße Bilder', 'interface surface reviewer design agent suggestion automatic by itself corrections per day 3D model files folder preview call up page window size pictures', 'interface vérificateur agent de design suggestion automatique corriger par jour modèle 3D fichiers dossier aperçu ouvrir la page taille de fenêtre images', '界面 审核员 设计智能体 建议 自动 修改 每天 3D 模型 文件 文件夹 预览 打开页面 窗口尺寸 图片', 'интерфейс проверяющий агент дизайна предложение сама автоматически доработка в день 3D-модель файлы папка предпросмотр открыть страницу размер окна изображения'),
  agents: line('Claude Codex Gemini Programm Befehl CLI hinzufügen', 'Claude Codex Gemini program command CLI add', 'Claude Codex Gemini programme commande CLI ajouter', '程序 命令 添加', 'программа команда добавить'),
  metadata: line('Priorität Labels Karte ändern erlauben Berechtigungen', 'priority labels change card allow rights', 'priorité étiquettes modifier carte autorisations', '优先级 标签 允许修改', 'приоритет метки менять карточку разрешения'),
  git: line('Basisbranch Branch Repository abrufen fetch Server Arbeitsordner Worktree', 'base branch repository fetch remote server work folder worktree', 'branche de base dépôt récupérer fetch serveur dossier de travail worktree', '基础分支 仓库 获取 服务器 工作文件夹', 'базовая ветка репозиторий получить fetch сервер рабочая папка'),
  workflows: line('Queue Autostart automatisch starten Ablauf Freigabe Route Spaltenregeln', 'autostart automatic start route approval column rules', 'démarrage automatique parcours validation', '自动启动 流程 批准', 'автозапуск автоматически маршрут разрешение'),
  effort: line('Denkaufwand nachdenken Reasoning Spalteneinstellungen', 'thinking level column settings', 'réflexion niveau réglages de colonne', '思考 列设置', 'размышление уровень настройки столбца'),
  columns: line('Spaltenfarbe umbenennen sortieren Autostart Spalteneinstellungen', 'rename sort tint autostart column settings', 'renommer trier teinte démarrage automatique', '重命名 排序 自动启动 列设置', 'переименовать сортировать автозапуск настройки'),
  browser: line('Webvorschau Webseite localhost Adresse Dev-Server Automatisierung', 'web preview website localhost address dev server', 'aperçu web site localhost adresse serveur', '网页预览 网站 地址', 'просмотр сайт адрес сервер'),
  guestLink: line('Gastlink Gast Einladung Leselink Kommentare Tailscale freigeben', 'guest link invitation read only comments Tailscale', 'lien invité invitation lecture commentaires', '访客 链接 邀请 评论', 'гость ссылка приглашение комментарии'),
  members: line('Rollen Berechtigungen Einladung einladen Personen Zugriff', 'roles rights invite invitation people access', 'rôles droits inviter invitation personnes accès', '角色 邀请 人员 访问', 'роли разрешения пригласить приглашение люди доступ'),
  teamManager: line('Manager Gesprächsprofil Fragen von Mitgliedern Antworten', 'manager conversation profile member questions replies', 'gestionnaire profil questions des membres réponses', '管理器 成员提问 回复', 'менеджер профиль вопросы участников ответы'),
  teamWorkflows: line('Projektpause Pause Autostart Reihenfolge Abhängigkeiten Voraussetzungen Workflow', 'project pause autostart order dependencies prerequisites workflow', 'pause du projet démarrage automatique ordre dépendances', '暂停 自动启动 顺序 依赖 工作流', 'пауза проекта автозапуск порядок зависимости процесс'),
  notifications: line('Benachrichtigungen Hinweise Glocke Ruhezeit Vorlauf Terminerinnerungen Teamkalender nicht stören stumm beendet geschlossen Hintergrund', 'alerts bell quiet hours do not disturb lead time calendar mute closed background', 'alertes cloche heures calmes ne pas déranger calendrier muet fermé arrière-plan', '铃铛 免打扰 日历 日程 静音 关闭 后台', 'оповещения колокольчик тихие часы не беспокоить календарь без звука закрыто фон'),
  version: line('Aktualisierung Revision Commit neue Fassung', 'upgrade revision commit release', 'actualisation révision commit', '升级 修订版本', 'обновить ревизия выпуск'),
  account: line('Konto Profilbild Avatar Anzeigename Anmeldung Abmelden Geräte', 'account avatar display name sign in sign out devices', 'compte avatar nom affiché connexion déconnexion appareils', '账户 头像 显示名称 登录 退出 设备', 'аккаунт аватар имя вход выход устройства'),
  boardSize: line('Spaltenbreite Spalten breiter schmaler leere einklappen Statusleiste ausblenden Agentenläufe Informationsdichte Dichte kompakt Platz', 'column width columns wider narrower empty collapse status bar hide density compact space', 'largeur colonnes plus larges étroites vides réduire barre d’état masquer densité compact', '列宽 更宽 更窄 空列 收起 状态栏 隐藏 紧凑 密度', 'ширина столбцов шире уже пустые свернуть строка состояния скрыть плотность компактно'),
  talkKey: line('Push-to-Talk Sprechtaste gedrückt halten Maustaste Nachlauf Eingabegerät', 'push to talk hold to speak talk key mouse button input device', 'appuyer pour parler maintenir touche souris périphérique', '按键说话 按住说话 鼠标 输入设备', 'нажми и говори удерживать клавишу говорить мышь устройство'),
  dictationSend: line('automatisch abschicken Chat Teamchat Nachricht freihändig Diktat', 'automatically chat team chat message hands-free dictation', 'automatiquement discussion d’équipe message mains libres dictée', '自动 聊天 团队 消息 听写', 'автоматически чат команда сообщение диктовка'),
  sounds: line('Ton Klang Lautstärke Signalton stumm Rückfrage Absturz abgestürzt wartet fertig fehlgeschlagen Systemhinweis', 'sound volume mute chime question crash waiting finished failed desktop notification', 'son volume muet question plantage attente terminé échec notification système', '声音 音量 静音 提问 崩溃 等待 完成 失败 系统通知', 'звук громкость без звука вопрос сбой ожидание готово ошибка системное уведомление'),
};

const strings = {
  label: line('Einstellungen durchsuchen', 'Search settings', 'Rechercher dans les paramètres', '搜索设置', 'Поиск в настройках'),
  example: line('z. B. Nachtmodus oder Gastlink', 'e.g. dark mode or guest link', 'p. ex. mode sombre ou langue', '例如：深色或语言', 'например, тёмная или язык'),
  results: line('Passende Einstellungen', 'Matching settings', 'Paramètres correspondants', '匹配的设置', 'Подходящие настройки'),
  none: line('Keine passende Einstellung. Versuche ein anderes Wort, zum Beispiel „Sprache“ oder „Rechte“.', 'No matching setting. Try another word, for example “language” or “permissions”.', 'Aucun paramètre correspondant. Essayez un autre mot, par exemple « langue » ou « droits ».', '没有匹配的设置。请尝试其他词，例如“语言”或“权限”。', 'Подходящих настроек нет. Попробуйте другое слово, например «язык» или «права».'),
  count: line('Treffer: {n}', 'Results: {n}', 'Résultats : {n}', '结果：{n}', 'Найдено: {n}'),
  clear: line('Suche leeren', 'Clear search', 'Effacer la recherche', '清除搜索', 'Очистить поиск'),
  device: line('Dieses Gerät', 'This device', 'Cet appareil', '此设备', 'Это устройство'),
  project: line('Dieses Projekt auf diesem Gerät', 'This project on this device', 'Ce projet sur cet appareil', '此设备上的此项目', 'Этот проект на этом устройстве'),
  team: line('Gemeinsam im Team', 'Shared with the team', 'Partagé avec l’équipe', '团队共享', 'Общее для команды'),
  account: line('Mein Konto', 'My account', 'Mon compte', '我的账户', 'Мой аккаунт'),
};

export function settingsSearchText(language: LanguagePreference) {
  return (key: keyof typeof strings) => strings[key][language];
}
