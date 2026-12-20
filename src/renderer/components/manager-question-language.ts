import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  open: line('Offene Fragen im Projekt', 'Open project questions', 'Questions ouvertes du projet', '项目待答问题', 'Открытые вопросы проекта'),
  more: line('Ältere Fragen', 'Older questions', 'Questions précédentes', '更早的问题', 'Ранние вопросы'),
  reload: line('Aktualisieren', 'Refresh', 'Actualiser', '刷新', 'Обновить'),
  empty: line('Keine offenen Fragen in aktiven, nicht stummgeschalteten Themen.', 'No open questions in active, unmuted topics.',
    'Aucune question ouverte dans les sujets actifs non masqués.', '未静音的活跃话题中没有待答问题。', 'В активных темах с уведомлениями нет открытых вопросов.'),
  loading: line('Fragen werden geprüft …', 'Checking questions…', 'Vérification des questions…', '正在检查问题…', 'Проверяем вопросы…'),
  general: line('Allgemein', 'General', 'Général', '常规', 'Общие'),
  answer: line('Öffentlich antworten', 'Reply publicly', 'Répondre publiquement', '公开回复', 'Ответить публично'),
  public: line('Deine Antwort ist nach dem Senden für das Team sichtbar.', 'Your answer will be visible to the team once sent.',
    'Votre réponse sera visible par l’équipe après envoi.', '发送后团队将看到你的回复。', 'Команда увидит ваш ответ после отправки.'),
  send: line('Antwort im Team senden', 'Send answer to team', 'Envoyer la réponse à l’équipe', '向团队发送回复', 'Отправить ответ команде'),
  sending: line('Wird gesendet …', 'Sending…', 'Envoi en cours…', '发送中…', 'Отправляем…'),
  sent: line('Antwort bestätigt', 'Answer confirmed', 'Réponse confirmée', '已确认回复', 'Ответ подтверждён'),
  answered: line('Beantwortet', 'Answered', 'Réponse reçue', '已回复', 'Есть ответ'),
  unanswered: line('Keine verknüpfte Antwort', 'No linked answer', 'Aucune réponse associée', '暂无关联回复', 'Нет связанного ответа'),
  replyTo: line('Antwort auf Frage', 'Answer to question', 'Réponse à la question', '回复问题', 'Ответ на вопрос'),
  source: line('Frage', 'Question', 'Question', '问题', 'Вопрос'),
  close: line('Zurück zum Gespräch', 'Back to conversation', 'Retour à la discussion', '返回聊天', 'Назад к обсуждению'),
  draft: line('Nicht gesendeter Entwurf', 'Unsent draft', 'Brouillon non envoyé', '未发送的草稿', 'Неотправленный черновик'),
  nested: line('Entferne @Manager am Anfang der Antwort.', 'Remove @Manager at the start of the reply.',
    'Retirez @Manager au début de la réponse.', '请删除回复开头的 @Manager。', 'Уберите @Manager в начале ответа.'),
  leave: line('Der öffentliche Antwortentwurf geht verloren. Trotzdem verlassen?', 'Leave and discard this public reply draft?',
    'Quitter et perdre ce brouillon de réponse publique ?', '要放弃这份公开回复草稿并离开吗？', 'Выйти и потерять черновик публичного ответа?'),
  uncertain: line('Der Versand ist unbestätigt. Prüfe zuerst, ob eine Antwort vorliegt.', 'Delivery is unconfirmed. Check for an answer first.',
    'L’envoi n’est pas confirmé. Vérifiez d’abord si une réponse existe.', '发送未确认。请先检查是否已有回复。', 'Отправка не подтверждена. Сначала проверьте наличие ответа.'),
  check: line('Antwortstatus prüfen', 'Check answer status', 'Vérifier la réponse', '检查回复状态', 'Проверить статус ответа'),
  missing: line('Die Frage hat sich geändert oder ist nicht mehr verfügbar.', 'This question has changed or is no longer available.',
    'La question a changé ou n’est plus disponible.', '问题已更改或不再可用。', 'Вопрос изменился или больше недоступен.'),
  unavailable: line('Fragen lassen sich gerade nicht prüfen.', 'Unable to check questions right now.',
    'Impossible de vérifier les questions pour le moment.', '暂时无法检查问题。', 'Сейчас проверить вопросы не удалось.'),
  full: line('Das Projekt hat die maximale Anzahl an Nachrichten erreicht.', 'The project message limit has been reached.',
    'Le projet a atteint sa limite de messages.', '项目消息数量已达上限。', 'Достигнут лимит сообщений проекта.'),
  other: line('Für diese Frage liegt schon eine Antwort vor. Dein Entwurf wurde nicht veröffentlicht.',
    'This question already has an answer. Your draft was not published.',
    'Cette question a déjà reçu une réponse. Votre brouillon n’a pas été publié.', '问题已有人回复。你的草稿没有发布。', 'На этот вопрос уже ответили. Ваш черновик не опубликован.'),
};
export function questionLabel(language: LanguagePreference) {
  return (key: keyof typeof copy) => copy[key][language];
}
