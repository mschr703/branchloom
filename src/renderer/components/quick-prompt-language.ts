import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

/** Ready questions for an agent that is already working on a card. */
export const agentPrompts = ['status', 'checks', 'extent', 'handoff'] as const;
export type AgentPrompt = typeof agentPrompts[number];

const words = {
  open: line('Prompts', 'Prompts', 'Prompts', '快捷提问', 'Промпты'),
  hint: line('Prompt auswählen', 'Choose a prompt', 'Choisir un prompt', '选择提问', 'Выбрать промпт'),
  search: line('Prompt suchen', 'Search prompts', 'Rechercher un prompt', '搜索提问', 'Поиск промптов'),
  clear: line('Suche leeren', 'Clear search', 'Effacer la recherche', '清空搜索', 'Очистить поиск'),
  noMatches: line('Kein passender Prompt.', 'No matching prompts.', 'Aucun prompt correspondant.', '没有匹配的提问。', 'Подходящих промптов нет.'),
  target: line('An', 'To', 'À', '发送给', 'Кому'),
  chooseAgain: line('Empfänger neu wählen', 'Choose a recipient again', 'Choisissez à nouveau un destinataire',
    '请重新选择接收方', 'Выберите получателя заново'),
  manager: line('Manager, nur für dich', 'Manager, only for you', 'Manager, pour vous seul', '经理（仅自己可见）', 'Менеджер, только для вас'),
  teamChat: line('Teamchat, für alle sichtbar', 'Team chat, visible to everyone', 'Chat d’équipe, visible par tous', '团队聊天（所有人可见）', 'Чат команды, видят все'),
  running: line('Laufende Agenten', 'Running agents', 'Agents en cours', '运行中的智能体', 'Работающие агенты'),
  team: line('Vom Team', 'From the team', 'De l’équipe', '团队提供', 'От команды'),
  own: line('Meine', 'Mine', 'Les miens', '我的', 'Мои'),
  ready: line('Vorlagen', 'Ready to use', 'Modèles', '内置', 'Готовые'),
  manage: line('Prompts verwalten', 'Manage prompts', 'Gérer les prompts', '管理提问', 'Управлять промптами'),
  draft: line('Öffnet als Entwurf', 'Opens as a draft', 'S’ouvre en brouillon', '以草稿打开', 'Откроется как черновик'),
  loading: line('Eigene Prompts werden geladen…', 'Loading your prompts…', 'Chargement de vos prompts…', '正在加载你的提问…', 'Загрузка ваших промптов…'),
  failedOwn: line('Deine Prompts sind gerade nicht lesbar.', 'Your prompts cannot be read right now.', 'Vos prompts sont illisibles pour le moment.',
    '暂时无法读取你的提问。', 'Ваши промпты сейчас недоступны.'),
  failedTeam: line('Die Prompts vom Team sind gerade nicht lesbar.', 'The team’s prompts cannot be read right now.',
    'Les prompts de l’équipe sont illisibles pour le moment.', '暂时无法读取团队的提问。', 'Промпты команды сейчас недоступны.'),
  checking: line('Vorlage wird geprüft…', 'Checking the prompt…', 'Vérification du modèle…', '正在检查模板…', 'Проверяем шаблон…'),
  retry: line('Neu laden', 'Reload', 'Actualiser', '重新加载', 'Обновить'),
  back: line('Zur Liste', 'Back to list', 'Retour à la liste', '返回列表', 'К списку'),
  card: line('Karte', 'Card', 'Carte', '卡片', 'Карточка'),
  selection: line('Auswahl', 'Selection', 'Sélection', '所选内容', 'Выбор'),
  apply: line('Übernehmen', 'Use prompt', 'Utiliser', '使用', 'Вставить'),
  length: line('Zusammen sind höchstens 600 Zeichen möglich.', 'The filled prompt can have up to 600 characters.',
    'Le prompt rempli est limité à 600 caractères.', '填写后最多 600 个字符。', 'Вместе не больше 600 символов.'),
  status: line('Stand melden', 'Report status', 'Faire le point', '汇报进度', 'Сообщить статус'),
  statusQuestion: line('Was ist an dieser Karte fertig, woran arbeitest du gerade und was fehlt noch? Antworte in höchstens fünf Zeilen.',
    'What is done on this card, what are you working on now and what is still missing? Answer in five lines or fewer.',
    'Qu’est-ce qui est terminé sur cette carte, sur quoi travailles-tu et que reste-t-il ? Réponds en cinq lignes maximum.',
    '这张卡片已完成什么？你正在做什么？还缺什么？请用不超过五行回答。',
    'Что по этой карточке готово, над чем ты работаешь сейчас и чего не хватает? Ответь не более чем в пяти строках.'),
  checks: line('Prüfungen ausführen', 'Run the checks', 'Lancer les vérifications', '运行检查', 'Запустить проверки'),
  checksQuestion: line('Führe die Tests und die Typprüfung dieses Projekts aus. Nenne jeden Fehler mit Datei und Grund. Behebe nur Fehler, die von deiner Änderung kommen.',
    'Run this project’s tests and type check. List every failure with its file and cause. Only fix failures caused by your change.',
    'Lance les tests et la vérification des types du projet. Cite chaque erreur avec son fichier et sa cause. Corrige seulement celles dues à ta modification.',
    '请运行该项目的测试和类型检查。列出每个错误的文件和原因。只修复由你的改动引起的错误。',
    'Запусти тесты и проверку типов проекта. Назови каждую ошибку с файлом и причиной. Исправляй только ошибки из-за твоего изменения.'),
  extent: line('Umfang prüfen', 'Check the scope', 'Vérifier le périmètre', '核对范围', 'Проверить объём'),
  extentQuestion: line('Vergleiche deine Änderungen mit der Beschreibung dieser Karte. Was fehlt noch und was geht darüber hinaus? Ändere dabei nichts.',
    'Compare your changes with this card’s description. What is missing and what goes beyond it? Do not change anything.',
    'Compare tes modifications avec la description de cette carte. Que manque-t-il et qu’est-ce qui dépasse la demande ? Ne modifie rien.',
    '请将你的改动与这张卡片的描述对比。还缺什么？哪些超出了要求？不要做任何更改。',
    'Сравни свои изменения с описанием карточки. Чего не хватает и что выходит за рамки? Ничего не меняй.'),
  handoff: line('Übergabe schreiben', 'Write a handoff', 'Rédiger un relais', '编写交接', 'Написать передачу'),
  handoffQuestion: line('Schreibe eine kurze Übergabe: Ergebnis, geänderte Dateien, ausgeführte Prüfungen, offene Punkte und nächster Schritt.',
    'Write a short handoff: result, changed files, checks you ran, open points and the next step.',
    'Rédige un court relais : résultat, fichiers modifiés, vérifications faites, points ouverts et prochaine étape.',
    '请写一份简短交接：结果、已改文件、已运行的检查、未决事项和下一步。',
    'Напиши короткую передачу: результат, изменённые файлы, выполненные проверки, открытые вопросы и следующий шаг.'),
};

export const quickPromptText = (language: LanguagePreference) => (key: keyof typeof words) => words[key][language];
