import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  describe: line('Manager nutzt Kartenbeschreibungen', 'Manager uses card descriptions',
    'Le gestionnaire utilise les descriptions des cartes', '管理器使用卡片描述', 'Менеджер использует описания карточек'),
  describedHint: line(
    'Deine Frage sehen alle im Projekt. Die Antwort sehen nur Mitglieder, die Agenten starten dürfen. Codex erhält den Gesprächskontext, passende Projektkarten und ihre Beschreibungen.',
    'Everyone in the project sees your question. Only members who may start agents can read the reply. Codex receives the conversation context, relevant project cards and their descriptions.',
    'Votre question est visible par tout le projet. Seuls les membres autorisés à lancer des agents peuvent lire la réponse. Codex reçoit le contexte de la discussion, les cartes pertinentes et leurs descriptions.',
    '项目中所有人都能看到你的问题。只有可以启动智能体的成员能看到回复。Codex 将收到对话上下文、相关项目卡片及其描述。',
    'Ваш вопрос видят все в проекте. Ответ увидят только участники, которым разрешён запуск агентов. Codex получает контекст беседы, связанные карточки и их описания.'),
  describedPrivacy: line(
    'Die ausgewählte und bis zu sieben ältere Nachrichten dieses Themas sowie passende gemeinsame Karten mit ihren Beschreibungen gehen an den Modellanbieter der Codex CLI des Hosts. Bei einer Frage zum Gesamtplan ist es die Kartenübersicht mit den Anfängen der Beschreibungen. Deine Frage sehen alle Projektmitglieder. Die AI-Antwort sehen nur Mitglieder, die Agenten starten dürfen.',
    'The host’s Codex CLI model provider receives the selected message, up to seven earlier messages from this topic and relevant shared cards with their descriptions. Questions about the whole plan include the card overview with the beginning of each description. All project members see your question. Only members who may start agents can read the AI reply.',
    'Le fournisseur du modèle de la CLI Codex de l’hôte reçoit le message choisi, jusqu’à sept messages antérieurs du sujet et les cartes pertinentes avec leurs descriptions. Pour le plan global, il reçoit la vue d’ensemble des cartes avec le début des descriptions. Votre question est visible par tous les membres du projet. Seuls les membres autorisés à lancer des agents peuvent lire la réponse de l’IA.',
    '主机的 Codex CLI 模型提供商将收到所选消息、此话题中最多七条早期消息以及相关共享卡片及其描述。涉及整体计划时会使用卡片概览和描述开头。所有项目成员都能看到你的问题。只有可以启动智能体的成员能看到 AI 回复。',
    'Поставщик модели Codex CLI на хосте получит выбранное сообщение, до семи предыдущих сообщений темы и подходящие общие карточки с описаниями. Для вопросов об общем плане используется обзор карточек с началом описаний. Ваш вопрос видят все участники проекта. Ответ ИИ увидят только участники, которым разрешён запуск агентов.'),
  audience: line('Sichtbar nur für Mitglieder, die Agenten starten dürfen', 'Visible only to members who may start agents',
    'Visible uniquement par les membres autorisés à lancer des agents', '仅可以启动智能体的成员可见',
    'Видно только участникам, которым разрешён запуск агентов'),
  restricted: line(
    'Diese Antwort enthält Inhalte aus Kartenbeschreibungen. Du kannst sie lesen, wenn du in diesem Projekt Agenten starten darfst.',
    'This reply contains content from card descriptions. You can read it once you may start agents in this project.',
    'Cette réponse reprend des descriptions de cartes. Vous pourrez la lire si vous êtes autorisé à lancer des agents dans ce projet.',
    '此回复包含卡片描述中的内容。获准在此项目中启动智能体后即可查看。',
    'Ответ содержит сведения из описаний карточек. Вы сможете прочитать его, когда вам разрешат запускать агентов в этом проекте.'),
  noPassage: line('Ohne wörtlichen Beleg aus der Beschreibung', 'No exact passage from the description',
    'Aucun extrait exact de la description', '没有描述原文作为依据', 'Без точной цитаты из описания'),
  manager: line('Manager', 'Manager', 'Gestionnaire', '管理器', 'Менеджер'),
  asked: line('Gefragt:', 'Asked:', 'Question :', '问题：', 'Вопрос:'),
  suggestion: line('AI-Vorschlag · keine Planänderung', 'AI suggestion · plan unchanged', 'Suggestion de l’IA · plan inchangé',
    'AI 建议 · 计划未更改', 'Предложение ИИ · план не изменён'),
  sources: line('Quellen:', 'Sources:', 'Sources :', '来源：', 'Источники:'),
  cards: line('Karten zur Antwort', 'Cards for this reply', 'Cartes liées à la réponse', '回复所依据的卡片', 'Карточки к ответу'),
  asOf: line('Stand {date}', 'As of {date}', 'État au {date}', '截至 {date}', 'На {date}'),
  message: line('Nachricht {id}', 'Message {id}', 'Message {id}', '消息 {id}', 'Сообщение {id}'),
  older: line('Nachricht {id} · älter', 'Message {id} · older', 'Message {id} · plus ancien', '消息 {id} · 较早', 'Сообщение {id} · раньше'),
  showSource: line('Quellnachricht {id} anzeigen', 'Show source message {id}', 'Afficher le message source {id}', '显示来源消息 {id}',
    'Показать исходное сообщение {id}'),
  checkSource: line('Ältere Quellnachricht {id} prüfen', 'Check older source message {id}', 'Vérifier l’ancien message source {id}',
    '检查较早的来源消息 {id}', 'Проверить раннее исходное сообщение {id}'),
  loadingSource: line('Lade Quellnachricht …', 'Loading source message…', 'Chargement du message source…', '正在加载来源消息…',
    'Загрузка исходного сообщения…'),
  sourceOffline: line('Quellnachricht nicht erreichbar:', 'Source message unavailable:', 'Message source indisponible :', '无法访问来源消息：',
    'Исходное сообщение недоступно:'),
  otherSource: line('Der Host bestätigte eine andere Quelle.', 'The host confirmed a different source.',
    'L’hôte a confirmé une autre source.', '主机确认了其他来源。', 'Хост подтвердил другой источник.'),
  olderSource: line('Ältere Quellnachricht', 'Older source message', 'Ancien message source', '较早的来源消息', 'Раннее исходное сообщение'),
  savedSource: line('Gespeicherte Teamnachricht · Quelle {id}', 'Saved team message · Source {id}', 'Message d’équipe enregistré · Source {id}',
    '已保存的团队消息 · 来源 {id}', 'Сохранённое сообщение команды · Источник {id}'),
  close: line('Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'),
  propose: line('Planung aus Antwort vorschlagen', 'Propose a plan from this reply', 'Proposer un plan à partir de la réponse',
    '根据此回复提出计划', 'Предложить план по ответу'),
};
export function managerReplyLabel(language: LanguagePreference) {
  return (key: keyof typeof copy, value = '') => copy[key][language].replace(/\{\w+\}/, () => value);
}
