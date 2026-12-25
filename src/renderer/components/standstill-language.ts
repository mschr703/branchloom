import type { Standstill, StandstillKind, StandstillOver } from '../../shared/standstill';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

/** Only what was recorded. Why an agent does not get on is not known, so it is not said. */
export const standstillPhrases = phraseBook({
  'Hat eine Frage an dich': ['Has a question for you', 'A une question pour vous', '有问题要问你', 'Есть вопрос к вам'],
  'Lauf gescheitert': ['Run failed', 'Échec de l’exécution', '运行失败', 'Запуск не удался'],
  'Nutzungslimit erreicht': ['Usage limit reached', 'Limite d’utilisation atteinte', '已达到使用限额', 'Лимит исчерпан'],
  'Immer derselbe Fehler': ['Same error again', 'Toujours la même erreur', '反复出现同一错误', 'Снова та же ошибка'],
  'Befehl dauert lange': ['Command takes long', 'Commande très longue', '命令运行时间很长', 'Команда идёт долго'],
  'Meldet sich nicht mehr': ['Has gone quiet', 'Ne donne plus de nouvelles', '不再有消息', 'Больше не отвечает'],
  'Er fragt seit {0}:': ['It has been asking since {0}:', 'Il attend une réponse depuis {0} :', '自 {0} 起一直在问：', 'Ждёт ответа с {0}:'],
  'Seit {0} arbeitet hier niemand mehr.': ['Nobody has been working here since {0}.', 'Plus personne n’y travaille depuis {0}.', '自 {0} 起无人处理。', 'С {0} здесь никто не работает.'],
  'Seit {0} ist das Limit von {1} erreicht. An der Karte entscheidest du, wie es weitergeht.': ['{1} has been at its limit since {0}. On the card you decide how it goes on.',
    '{1} a atteint sa limite depuis {0}. Décidez de la suite sur la carte.', '{1} 自 {0} 起已达到限额。请在卡片上决定如何继续。', 'С {0} исчерпан лимит {1}. Что дальше, вы решаете на карточке.'],
  '{0}-mal hintereinander kam dieser Fehler:': ['This error came {0} times in a row:', 'Cette erreur est survenue {0} fois de suite :', '此错误已连续出现 {0} 次：', 'Эта ошибка повторилась {0} {0|раз|раза|раз} подряд:'],
  'Seit {0} läuft dieser Befehl:': ['This command has been running since {0}:', 'Cette commande tourne depuis {0} :', '此命令自 {0} 起一直在运行：', 'Эта команда выполняется с {0}:'],
  'Seit {0} kommt nichts Neues von ihm.': ['Nothing new has come from it since {0}.', 'Il n’a rien signalé de nouveau depuis {0}.', '自 {0} 起没有任何新消息。', 'С {0} от него ничего нового.'],
  'Inzwischen geht es weiter.': ['It goes on by now.', 'Cela avance de nouveau.', '现在已继续进行。', 'Работа уже продолжается.'],
  'Beantwortet.': ['Answered.', 'Réponse donnée.', '已回答。', 'Ответ дан.'],
  'Inzwischen neu gestartet.': ['Started again since.', 'Relancé entre-temps.', '此后已重新启动。', 'С тех пор запущен заново.'],
  'Der Lauf ist inzwischen beendet.': ['The run has ended since.', 'L’exécution est terminée entre-temps.', '运行此后已结束。', 'Запуск с тех пор завершён.'],
  'Die Karte ist inzwischen erledigt.': ['The card is done by now.', 'La carte est réglée entre-temps.', '卡片现已处理完毕。', 'Карточка уже закрыта.'],
  '{0} {0|Agent kommt|Agenten kommen} vielleicht nicht weiter': ['{0} {0|agent|agents} may be stuck', '{0} {0|agent est peut-être bloqué|agents sont peut-être bloqués}', '{0} 个智能体可能卡住了',
    '{0} {0|агент, возможно, застрял|агента, возможно, застряли|агентов, возможно, застряли}'],
  '{0} {0|Karte wartet|Karten warten} auf dich': ['{0} {0|card waits|cards wait} for you', '{0} {0|carte vous attend|cartes vous attendent}', '{0} 张卡片在等你处理', '{0} {0|карточка ждёт|карточки ждут|карточек ждут} вас'],
  'Von selbst hält der Manager hier nichts an. Stoppen kannst du den Lauf an der Karte.': ['The manager stops nothing here by itself. You can stop the run on the card.',
    'Le manager n’arrête rien ici de lui-même. Vous pouvez arrêter l’exécution sur la carte.', '项目经理不会自行停止运行。你可以在卡片上停止。', 'Сам менеджер здесь ничего не останавливает. Остановить запуск можно на карточке.'],
  'Karte öffnen': ['Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'],
});

type Text = ReturnType<typeof standstillPhrases.speak>;
const names = { question: 'Hat eine Frage an dich', crash: 'Lauf gescheitert', limit: 'Nutzungslimit erreicht', repeat: 'Immer derselbe Fehler', command: 'Befehl dauert lange',
  silent: 'Meldet sich nicht mehr' } as const satisfies Record<StandstillKind, string>;
const ends = { moves: 'Inzwischen geht es weiter.', answered: 'Beantwortet.', again: 'Inzwischen neu gestartet.', ended: 'Der Lauf ist inzwischen beendet.', done: 'Die Karte ist inzwischen erledigt.' } as const satisfies Record<StandstillOver, string>;

/** Today only the time counts. */
export function clockTime(t: Pick<Text, 'date'>, at: string): string {
  const day = (value: Date) => value.toDateString();
  return t.date(at, { ...(day(new Date(at)) !== day(new Date()) && { weekday: 'short', day: 'numeric', month: 'numeric' }), hour: '2-digit', minute: '2-digit' });
}

export const standstillName = (language: LanguagePreference, { kind }: Standstill): string => standstillPhrases.text(language, names[kind]);
export const standstillOver = (t: Text, over: StandstillOver): string => t(ends[over]);
/** What shows it. The question, the command or the error stands behind it, word for word. */
export function standstillProof(t: Text, { kind, since, text, times }: Standstill): string {
  const at = clockTime(t, since);
  switch (kind) {
    case 'question': return t('Er fragt seit {0}:', at);
    case 'crash': return t('Seit {0} arbeitet hier niemand mehr.', at);
    case 'limit': return t('Seit {0} ist das Limit von {1} erreicht. An der Karte entscheidest du, wie es weitergeht.', at, text);
    case 'repeat': return t('{0}-mal hintereinander kam dieser Fehler:', times ?? 0);
    case 'command': return t('Seit {0} läuft dieser Befehl:', at);
    case 'silent': return t('Seit {0} kommt nichts Neues von ihm.', at);
  }
}
/** The same in one line, for places without room. */
export function standstillLine(language: LanguagePreference, standstill: Standstill): string {
  const quoted = standstill.kind === 'command' || standstill.kind === 'repeat';
  return standstillProof(standstillPhrases.speak(language), standstill) + (quoted && standstill.text ? ' ' + standstill.text : '');
}
