import type { AnswerLanguage } from './answer-language';
import { watchOrderHours } from './manager-watch';

/** What the manager reports from a shared board, most urgent first. It rests on saved facts, no model is asked. */
export const TEAM_FINDINGS = ['failed', 'silent', 'needs', 'done', 'ready'] as const;
export type TeamFindingKind = typeof TEAM_FINDINGS[number];
export interface TeamFinding { kind: TeamFindingKind; cardId: string; title: string }
/** A regular look at the shared board. It only leads to messages, never to a start or a change. */
export interface TeamWatchView { everyHours: number; nextAt: string }

const ends = /(?<!\p{L})(?:nicht mehr|kein\p{L}* mehr|hör\p{L}* (?:\p{L}+ )?auf|aufhören|stopp?\p{L}*|no longer|don['’]t|do not)(?!\p{L})/iu;
/** A sentence like this only makes sense together with the order before it. */
const continues = /^(?:und |and )?(?:wenn|falls|sonst|dann|ansonsten|if|otherwise|then)(?!\p{L})/iu;
const looks = /(?<!\p{L})(?:nach(?:zu)?schau\p{L}*|nach(?:zu)?seh\p{L}*|checking|looking)(?!\p{L})/iu;
const regularly = /(?<!\p{L})(?:regelmäßig|regelmässig|regularly|(?:alle|jede|every)\s+\S+\s+(?:stunden?|hours?))(?!\p{L})/iu;
function orderIn(sentence: string): { everyHours: number | null } | null {
  const everyHours = watchOrderHours(sentence);
  if (ends.test(sentence)) return everyHours || (looks.test(sentence) && regularly.test(sentence)) ? { everyHours: null } : null;
  return everyHours ? { everyHours } : null;
}
/** An order to look regularly, or to stop that. `rest` is what else the message asks for. */
export function chatWatchOrder(message: string): { everyHours: number | null; rest: string } | null {
  const sentences = message.replace(/^\s*@manager(?!\p{L})[\s,:]*/iu, '').split(/(?<=[.!?])\s+|\n+/u).map(part => part.trim()).filter(Boolean);
  const at = sentences.findIndex(orderIn);
  if (at < 0) return null;
  const rest = sentences.filter((sentence, index) => index !== at && !orderIn(sentence) && !(index > at && continues.test(sentence)));
  return { everyHours: orderIn(sentences[at]!)!.everyHours, rest: rest.join(' ') };
}

type Words = Record<TeamFindingKind, (count: number) => string> & {
  look: (facts: string) => string; more: string; hourly: string; daily: string; every: (hours: number) => string; order: (rhythm: string) => string; ended: string; refused: string;
};
const one = (word: string, many: string) => (count: number) => `${count} ${count === 1 ? word : many}`;
/** The message is part of the conversation, so it has one language: that of the person who switched the manager on. */
const texts: Record<AnswerLanguage, Words> = {
  de: { failed: one('ohne Ergebnis beendet', 'ohne Ergebnis beendet'), silent: one('meldet sich nicht mehr', 'melden sich nicht mehr'), needs: one('wartet auf euch', 'warten auf euch'),
    done: one('fertig', 'fertig'), ready: one('kann jetzt starten', 'können jetzt starten'), look: facts => `Ich habe nachgeschaut: ${facts}.`, more: 'Hier stehen die wichtigsten:',
    hourly: 'jede Stunde', daily: 'einmal am Tag', every: hours => `alle ${hours} Stunden`,
    order: rhythm => `Ich schaue ab jetzt ${rhythm} nach und schreibe hier, was fertig oder gescheitert ist und was auf euch wartet. Von selbst starte oder ändere ich dabei nichts.`,
    ended: 'Ich schaue nicht mehr regelmäßig nach.', refused: 'Regelmäßiges Nachschauen kann nur einschalten, wer mich hier mitlesen lässt.' },
  en: { failed: one('ended without a result', 'ended without a result'), silent: one('no longer reports', 'no longer report'), needs: one('waits for you', 'wait for you'),
    done: one('finished', 'finished'), ready: one('can start now', 'can start now'), look: facts => `I had a look: ${facts}.`, more: 'Here are the most important ones:',
    hourly: 'every hour', daily: 'once a day', every: hours => `every ${hours} hours`,
    order: rhythm => `From now on I look ${rhythm} and write here what has finished or failed and what waits for you. I start and change nothing by myself while doing so.`,
    ended: 'I no longer look regularly.', refused: 'Only the person who lets me read along here can switch on regular looks.' },
  fr: { failed: one('arrêtée sans résultat', 'arrêtées sans résultat'), silent: one('ne donne plus de nouvelles', 'ne donnent plus de nouvelles'), needs: one('vous attend', 'vous attendent'),
    done: one('terminée', 'terminées'), ready: one('peut démarrer', 'peuvent démarrer'), look: facts => `J’ai vérifié les cartes\u00a0: ${facts}.`, more: 'Voici les plus importantes\u00a0:',
    hourly: 'toutes les heures', daily: 'une fois par jour', every: hours => `toutes les ${hours} heures`,
    order: rhythm => `À partir de maintenant, je vérifie ${rhythm} et j’écris ici ce qui est terminé ou a échoué et ce qui vous attend. Je ne lance et ne modifie rien de moi-même.`,
    ended: 'Je ne vérifie plus régulièrement.', refused: 'Seule la personne qui me laisse suivre cette discussion peut activer les vérifications régulières.' },
  'zh-CN': { failed: count => `${count} 张无结果结束`, silent: count => `${count} 张不再有消息`, needs: count => `${count} 张在等你们处理`, done: count => `${count} 张已完成`, ready: count => `${count} 张现在可以启动`,
    look: facts => `我查看了一下：${facts.replaceAll(', ', '，')}。`, more: '以下是最重要的：', hourly: '每小时', daily: '每天', every: hours => `每 ${hours} 小时`,
    order: rhythm => `从现在起我会${rhythm}查看一次，并在这里写明哪些已完成或失败、哪些在等你们处理。我不会自行启动或更改任何内容。`,
    ended: '我不再定期查看。', refused: '只有让我关注此聊天的人才能开启定期查看。' },
  ru: { failed: count => `без результата: ${count}`, silent: count => `не отвечают: ${count}`, needs: count => `ждут вас: ${count}`, done: count => `готово: ${count}`, ready: count => `можно запустить: ${count}`,
    look: facts => `Я проверил карточки. ${facts[0]!.toUpperCase()}${facts.slice(1)}.`, more: 'Вот самые важные:', hourly: 'каждый час', daily: 'раз в день', every: hours => `раз в ${hours} ч`,
    order: rhythm => `Теперь я проверяю карточки ${rhythm} и пишу здесь, что готово или не удалось и что ждёт вас. Сам я при этом ничего не запускаю и не меняю.`,
    ended: 'Я больше не проверяю карточки регулярно.', refused: 'Регулярные проверки может включить только тот, кто разрешил мне читать этот чат.' },
};

export function lookText(language: AnswerLanguage, counts: Record<TeamFindingKind, number>, shortened: boolean): string {
  const t = texts[language];
  return t.look(TEAM_FINDINGS.filter(kind => counts[kind]).map(kind => t[kind](counts[kind])).join(', ')) + (shortened ? ` ${t.more}` : '');
}
/** The answer to an order. Null: it was ended. */
export function orderText(language: AnswerLanguage, order: number | null | 'refused'): string {
  const t = texts[language];
  return order === 'refused' ? t.refused : order === null ? t.ended : t.order(order === 1 ? t.hourly : order === 24 ? t.daily : t.every(order));
}
