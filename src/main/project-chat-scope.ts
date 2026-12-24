import type { ProjectChatInput } from '../shared/project-chat';
import { asksForProjectPlan, withoutAnyProject } from './project-card-context';

/** Only after two attempts. Every other answer keeps the agent's own words. */
export const unprovenText = {
  de: 'Das konnte ich nicht an deinen Karten belegen. Frag gern noch einmal oder nenne mir die Karte.',
  en: 'I could not back that up with your cards. Feel free to ask again or name the card.',
  fr: 'Je n’ai pas pu le confirmer avec tes cartes. Tu peux reposer la question ou nommer la carte.',
  'zh-CN': '我无法用你的卡片证实这一点。你可以再问一次，或告诉我是哪张卡片。',
  ru: 'Я не смог подтвердить это твоими карточками. Спроси ещё раз или назови карточку.',
};

// Saved conversations from earlier versions still carry these texts instead of a basis.
const generalLabels = ['Allgemein ·', 'General answer ·', 'Réponse générale ·', '一般性回答 ·', 'Общий ответ ·'];
const missingAnswers = ['Dazu finde ich im Projekt noch keinen Beleg. Wie heißt die passende Karte oder welche Nummer hat sie?',
  'I could not verify that in this project. Which card title or number should I check?',
  'Je ne trouve pas de réponse vérifiable dans ce projet. Quel est le titre ou le numéro de la carte concernée ?',
  '我还没有在项目中找到依据。可以告诉我相关卡片的标题或编号吗？',
  'В проекте я пока не нашёл подтверждения. Подскажите название или номер нужной карточки.'];
/** An agent may copy the old label from the conversation. */
export const withoutGeneralLabel = (answer: string) =>
  answer.slice(generalLabels.find(label => answer.startsWith(label))?.length ?? 0).trim();

/** `project`: a statement needs evidence. `general`: no project data leaves the store. `open`: the board helps, general knowledge may answer. */
export type ChatScope = 'project' | 'general' | 'open';

const words = (...patterns: string[]) => new RegExp(`(?<!\\p{L})(?:${patterns.join('|')})(?!\\p{L})`, 'u');

const codeWords = words('(?:quell|programm|source)?codes?', 'quelltext\\p{L}*', 'git(?:hub|lab)?', 'commits?', 'branch(?:es)?', 'merge[dns]?', 'pull ?requests?', 'repos?', 'repositor\\p{L}*', 'dateien', 'datei',
  'änderung\\p{L}*', 'geändert', 'programmiert', 'implementiert', 'files?', 'chang(?:es?|ed)', 'implemented', 'fichiers?', 'dépôt', 'modifi\\p{L}*',
  'код\\p{L}{0,2}', 'файл\\p{L}*', 'коммит\\p{L}*', 'репозитори\\p{L}*', 'измени\\p{L}*');
export const mentionsCode = (texts: readonly string[]) => texts.some(text => codeWords.test(text.toLowerCase()) || /代码|文件|提交|仓库|更改|改动/u.test(text));

const projectWords = words('unser\\p{L}*', 'projekt\\p{L}*', 'karten?', 'aufgaben?', 'board', 'status', 'stand', 'fertig', 'geplant', 'umgesetzt', 'offen', 'bereits', 'wurden?',
  'our', 'project', 'cards?', 'tasks?', 'finished', 'done', 'planned', 'implemented', 'notre', 'nos', 'projet', 'cartes?', 'наш\\p{L}*', 'проект\\p{L}*', 'карточк\\p{L}*');
/** Wishes and requests for ideas can be discussed even if they mention the own project. */
const advice = words('(?:ich|wir|man) (?:soll|will|woll|möcht|könn|brauch|hätte)\\p{L}*', '(?:soll|woll|möcht|könn)\\p{L}* (?:ich|wir|man)',
  'hilf', 'helfen', 'ideen?', 'tipps?', 'vorschl\\p{L}*', 'empf(?:ehl|iehl)\\p{L}*', 'worauf', 'brainstorm\\p{L}*',
  '(?:i|we) (?:should|could|want|need|would like)', '(?:should|could) (?:i|we)', 'help', 'ideas?', 'tips?', 'suggest\\p{L}*', 'recommend\\p{L}*', 'advice',
  '(?:je|nous) (?:veux|voul|voudr)\\p{L}*', '(?:devr|pourr)\\p{L}+', 'aide\\p{L}*', 'idées?', 'conseil\\p{L}*', 'recommand\\p{L}*',
  'хо(?:чу|тим)', 'помо[гж]\\p{L}*', 'иде[яиюй]', '(?:по)?совет\\p{L}*', 'предлож\\p{L}*');
const greeting = /^(?:hi|hey|hallo|guten (?:tag|morgen|abend)|hello|bonjour|salut|привет|你好)[\s!,.?！。]*$/u;
const generalQuestion = words('grundsätzlich', 'allgemein',
  'wie (?:geht|funktionier\\p{L}*|kann ich|macht man|würde man)', 'was (?:ist|sind|bedeutet)', 'erklär\\p{L}*', 'ich möchte', 'ich hätte gern', 'explain',
  'what (?:is|are)', 'how (?:do|does|can i|would)', 'comment fonctionne', 'qu[\'’]est-ce que', 'explique', 'как работает', 'что такое', 'объясни');
/** "What is an inventory" asks for knowledge. "What is next" asks for this project. */
const anyThing = words('ein(?:e[mnrs]?)?', 'an?', 'une?', 'man', 'allgemein\\p{L}*', 'grundsätzlich', 'generally', 'in general', 'en général', 'bedeutet', 'что такое', 'обычно');
const here = words('hier', 'jetzt', 'nächst\\p{L}*', 'weiter', 'heute', 'morgen', 'here', 'now', 'next', 'today', 'ici', 'maintenant', 'ensuite', 'здесь', 'сейчас', 'дальше');
const followUpQuestion = /^(?:und|dann|warum|wieso|weshalb|and|then|why|et|pourquoi|и|почему)(?!\p{L})|^(?:那|为什么)/u;
const shortReply = /^(?:ja|nein|ok|okay|gerne?|bitte|(?:vielen )?dank|danke|super|prima|toll|cool|perfekt|genau|stimmt|richtig|(?:alles )?klar|verstanden|(?:zum|ein) beispiel|mehr|kürzer|yes|no|fine|great|perfect|exactly|right|sure|thanks|thank you|got it|please|an example|more|shorter|oui|non|d['’]accord|merci|parfait|très bien|exactement|un exemple|да|нет|хорошо|спасибо|отлично|точно|понятно|например)(?!\p{L})|^(?:好|谢谢|是的|不是|明白|举例|继续)/u;
/** "The inventory" can be a card, "an inventory" is general. "Das hilft" names nothing. */
const namedThing = /(?<!\p{L})(?:der|die|das(?! (?:hilft|ist|war|wäre|geht|reicht|passt|klingt|stimmt|macht|sieht|kann|hat))|den|dem|des|diese[mnrs]?|the|le|la|les) \p{L}{3,}|(?<!\p{L})l['’]\p{L}{3,}/u;
/** "Such a game" and "my game" mean this project, even if they do not name it. */
const ownThing = words('so (?:ein\\p{L}*|was)', 'solch\\p{L}*', 'mein\\p{L}*', 'my', 'such', 'like (?:this|that|mine)', 'm(?:on|a|es)', 'tel(?:le)?s?', 'comme (?:ça|celui-ci)',
  'мо(?:й|я|ё|и|его|ей|их|ём)', 'так(?:ой|ая|ое|ие|ого|их)');
const pointsBack = words('das', 'dies', 'davon', 'dazu', 'damit', 'dafür', 'darüber', 'it', 'that', 'this', 'ça', 'cela', 'это');

function messageScope(text: string, context: ChatScope | null): ChatScope {
  const wish = advice.test(text);
  if (/#[\da-f]+|[a-f0-9]{8}-[a-f0-9]{4}-/u.test(text)) return 'project';
  if (!wish && (projectWords.test(withoutAnyProject(text)) || asksForProjectPlan(text) || /我们的|项目|卡片|进度/u.test(text))) return 'project';
  if (context === 'project') {
    if (followUpQuestion.test(text)) return wish ? 'open' : 'project';
    if (shortReply.test(text) || pointsBack.test(text)) return 'open';
  }
  const general = followUpQuestion.test(text) ? context === 'general'
    : shortReply.test(text) || greeting.test(text) ||
      (generalQuestion.test(text) && anyThing.test(text) && !here.test(text)) || /什么是|一般|通常/u.test(text);
  return general && !namedThing.test(text) && !ownThing.test(text) && !/我的|这样|这种/u.test(text) ? 'general' : 'open';
}

/** Read the last message in its conversation. `from` follows the last project answer, so its content stays out of a general reply. */
export function conversationScope(turns: ProjectChatInput['turns']) {
  let context: ChatScope | null = null;
  let from = 0;
  let scope: ChatScope = 'open';
  let continues = false;
  const questions: string[] = [];
  for (const [index, turn] of turns.entries()) {
    if (turn.role === 'assistant') {
      if (turn.basis ? turn.basis === 'general' || turn.basis === 'talk' : generalLabels.some(label => turn.text.startsWith(label))) continue;
      context = 'project';
      if (turn.basis !== 'missing' && !missingAnswers.includes(turn.text)) from = index + 1;
      continue;
    }
    const text = turn.text.trim().toLowerCase().replace(/\s+/gu, ' ');
    scope = messageScope(text, context);
    // "Thanks" or "and why?" stay with the subject before them.
    continues = shortReply.test(text) || followUpQuestion.test(text);
    if (index === turns.length - 1) break;
    if (!shortReply.test(text)) questions.push(turn.text);
    if (scope === 'project') context = 'project';
    else if (!continues) context = 'general';
  }
  return { scope, from, questions, continues };
}
