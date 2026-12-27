import type { DescriptionAccess } from '../../shared/cloud-private-chat';
import { deviceManagerErrors as codes } from '../../shared/device-manager';
import { claudeReason } from '../claude-reason';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import { teamManagerText } from './team-manager-language';

export const privateChatText = phraseBook({
  'Mit dem Team-Manager aufteilen': ['Split with the team manager', 'Répartir avec le gestionnaire de l’équipe', '和团队管理器一起拆分', 'Разбить с менеджером команды'],
  'Bitte teile dieses Ziel in mehrere Karten auf. Zeig uns zuerst den Entwurf.': [
    'Please split this goal into several cards. Show us the draft first.', 'Divise cet objectif en plusieurs cartes. Montre-nous d’abord le brouillon.',
    '请将这个目标拆分成多张卡片，先给我们看草稿。', 'Раздели эту цель на несколько карточек. Сначала покажи нам черновик.'],
  'Alle im Projekt sehen die Nachricht, wenn du sie im Teamchat sendest. Die private Antwort und ihre Quellen bleiben hier.': [
    'Everyone in the project sees the message when you send it in team chat. The private answer and its sources stay here.',
    'Toute l’équipe du projet verra le message quand tu l’enverras dans la discussion d’équipe. La réponse privée et ses sources restent ici.',
    '在团队聊天中发送后，项目中的所有人都能看到这条消息。私人回复及其来源会留在这里。',
    'Когда отправишь сообщение в командном чате, его увидят все участники проекта. Личный ответ и его источники останутся здесь.'],
  'Vorschau für den Teamchat': ['Team chat preview', 'Aperçu pour la discussion d’équipe', '团队聊天预览', 'Предпросмотр для командного чата'],
  'Was soll das Team planen?': ['What should the team plan?', 'Que doit planifier l’équipe ?', '团队要规划什么？', 'Что нужно спланировать команде?'],
  'Entferne Links, Erwähnungen und private Angaben aus dem Ziel.': ['Remove links, mentions and private details from the goal.',
    'Retire les liens, les mentions et les informations privées de l’objectif.', '请移除目标中的链接、提及和私人信息。', 'Убери из цели ссылки, упоминания и личные данные.'],
  'Meine letzte Frage einsetzen': ['Insert my last question', 'Insérer ma dernière question', '插入我上一个问题', 'Вставить мой последний вопрос'],
  'Als Entwurf im Teamchat öffnen': ['Open as a draft in team chat', 'Ouvrir comme brouillon dans la discussion d’équipe', '在团队聊天中打开草稿', 'Открыть черновик в командном чате'],
  'Von bis zu zehn passenden Karten ist auch die Beschreibung dabei.': ['For up to ten matching cards the description is included too.', 'Pour dix cartes pertinentes au maximum, la description est également transmise.', '其中最多 10 张相关卡片还会附带描述。', 'Не более чем для десяти подходящих карточек передаётся и описание.'],
  'Beschreibungen sind nicht dabei. In diesem Projekt lesen sie nur Mitglieder, die Agenten starten dürfen.': ['Descriptions are not included. In this project only members who may start agents can read them.', 'Les descriptions ne sont pas transmises. Dans ce projet, seuls les membres autorisés à lancer des agents peuvent les lire.', '不包括描述。在此项目中，只有可以启动智能体的成员才能阅读描述。', 'Описания не передаются. В этом проекте их читают только участники, которые могут запускать агентов.'],
  'Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.': ['Descriptions are not included. This team server does not support that yet.', 'Les descriptions ne sont pas transmises. Ce serveur d’équipe ne le permet pas encore.', '不包括描述。此团队服务器尚不提供描述。', 'Описания не передаются. Этот сервер команды пока их не предоставляет.'],
  'Beschreibungen sind nicht dabei, weil die Antwort ans Team gehen kann.': ['Descriptions are not included because the answer may go to the team.', 'Les descriptions ne sont pas transmises, car la réponse peut être envoyée à l’équipe.', '不包括描述，因为回答可能会发送给团队。', 'Описания не передаются, потому что ответ может быть отправлен команде.'],
  'Frag deinen Manager': ['Ask your manager', 'Interrogez votre gestionnaire', '询问你的管理器', 'Спросите своего менеджера'],
  'Er kennt die Karten von {0}. Deine Fragen und seine Antworten siehst nur du.': ['It knows the cards of {0}. Only you see your questions and its answers.', 'Il connaît les cartes de {0}. Vous seul voyez vos questions et ses réponses.', '它了解 {0} 的卡片。只有你能看到你的问题和它的回答。', 'Он знает карточки проекта {0}. Ваши вопросы и его ответы видите только вы.'],
  'Er kennt die Karten dieses Projekts. Deine Fragen und seine Antworten siehst nur du.': ['It knows the cards of this project. Only you see your questions and its answers.', 'Il connaît les cartes de ce projet. Vous seul voyez vos questions et ses réponses.', '它了解此项目的卡片。只有你能看到你的问题和它的回答。', 'Он знает карточки этого проекта. Ваши вопросы и его ответы видите только вы.'],
  'Was ist als Nächstes dran?': ['What comes next?', 'Quelle est la prochaine étape ?', '接下来该做什么？', 'Что делать дальше?'],
  'Wo hängt es gerade?': ['Where are we stuck?', 'Où en est-on bloqués ?', '目前卡在哪里？', 'Где сейчас застряли?'],
  'Gib mir einen kurzen Überblick.': ['Give me a short overview.', 'Donne-moi un bref aperçu.', '给我一个简短的概览。', 'Дай краткий обзор.'],
  'Fragen': ['Ask', 'Demander', '提问', 'Спросить'],
  'Beispielfragen': ['Example questions', 'Exemples de questions', '示例问题', 'Примеры вопросов'],
  'Was wird mitgeschickt?': ['What is sent along?', 'Qu’est-ce qui est transmis ?', '会一并发送什么？', 'Что передаётся?'],
  'Agent für deine Fragen': ['Agent for your questions', 'Agent pour vos questions', '回答你问题的智能体', 'Агент для ваших вопросов'],
  '{0} {0|Beschreibung|Beschreibungen} gelesen': ['Read {0} {0|description|descriptions}', '{0} {0|description lue|descriptions lues}', '已读取 {0} 张卡片的描述', 'Прочитано описаний: {0}'],
});

/** Questions that every project can answer. A click asks them right away. */
export const managerExamples = ['Was ist als Nächstes dran?', 'Wo hängt es gerade?', 'Gib mir einen kurzen Überblick.'] as const;
/** What the disclosure below the input says about descriptions. */
export const descriptionNote = {
  included: 'Von bis zu zehn passenden Karten ist auch die Beschreibung dabei.',
  right: 'Beschreibungen sind nicht dabei. In diesem Projekt lesen sie nur Mitglieder, die Agenten starten dürfen.',
  service: 'Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.',
  team: 'Beschreibungen sind nicht dabei, weil die Antwort ans Team gehen kann.',
} as const satisfies Record<DescriptionAccess, keyof typeof privateChatText.book>;

/** Why no answer came, as far as the reason says it. */
export function privateChatFailure(language: LanguagePreference, reason: unknown, fallback: string) {
  const t = teamManagerText[language], detail = String(reason);
  const known = [[codes.limit, t.limit], [codes.changed, t.changed], [codes.input, t.input], [codes.cancelled, t.cancelled],
    [codes.stop, t.stopError], [codes.cleanup, t.cleanup], [codes.busy, t.busy]] as const;
  return known.find(([code]) => detail.includes(code))?.[1] ?? claudeReason(language, reason) ?? fallback;
}
