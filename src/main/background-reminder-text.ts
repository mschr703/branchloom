import type { ReminderLanguage } from '../shared/background-reminders';

const locales: Record<ReminderLanguage, string> = {
  de: 'de-DE', en: 'en-US', fr: 'fr-FR', 'zh-CN': 'zh-CN', ru: 'ru-RU',
};

interface Copy {
  meeting: string; review: string; event: string;
  today(kind: string, time: string): string;
  later(kind: string, date: string, time: string): string;
  running(kind: string, time: string): string;
  details: string;
  unverified(date: string, time: string): string;
}

const copy: Record<ReminderLanguage, Copy> = {
  de: { meeting: 'Meeting', review: 'Review', event: 'Teamtermin',
    today: (kind, time) => `${kind} um ${time} Uhr`,
    later: (kind, date, time) => `${kind} am ${date}, ${time} Uhr`,
    running: (kind, time) => `${kind} läuft seit ${time} Uhr`,
    details: 'Einzelheiten stehen in Branchloom.',
    unverified: (date, time) => `Zuletzt bestätigt am ${date}, ${time} Uhr. Der aktuelle Stand ließ sich nicht prüfen.` },
  en: { meeting: 'Meeting', review: 'Review', event: 'Team event',
    today: (kind, time) => `${kind} at ${time}`,
    later: (kind, date, time) => `${kind} on ${date}, ${time}`,
    running: (kind, time) => `${kind} started at ${time}`,
    details: 'Open Branchloom for details.',
    unverified: (date, time) => `Last confirmed on ${date}, ${time}. The current status could not be checked.` },
  fr: { meeting: 'Réunion', review: 'Revue', event: 'Événement d’équipe',
    today: (kind, time) => `${kind} à ${time}`,
    later: (kind, date, time) => `${kind} le ${date} à ${time}`,
    running: (kind, time) => `${kind} en cours depuis ${time}`,
    details: 'Les détails se trouvent dans Branchloom.',
    unverified: (date, time) => `Dernière confirmation le ${date} à ${time}. L’état actuel n’a pas pu être vérifié.` },
  'zh-CN': { meeting: '会议', review: '评审', event: '团队日程',
    today: (kind, time) => `${kind}将于 ${time} 开始`,
    later: (kind, date, time) => `${kind}将于 ${date} ${time} 开始`,
    running: (kind, time) => `${kind}已于 ${time} 开始`,
    details: '请在 Branchloom 中查看详情。',
    unverified: (date, time) => `上次确认时间：${date} ${time}。暂时无法核实当前状态。` },
  ru: { meeting: 'Встреча', review: 'Проверка', event: 'Событие команды',
    today: (kind, time) => `${kind} в ${time}`,
    later: (kind, date, time) => `${kind}: ${date}, ${time}`,
    running: (kind, time) => `${kind} идёт с ${time}`,
    details: 'Подробности в Branchloom.',
    unverified: (date, time) => `Последнее подтверждение: ${date}, ${time}. Текущее состояние проверить не удалось.` },
};

export interface ReminderFacts {
  startsAt: string;
  now: Date;
  /** Present only after a current, authorized read. */
  confirmed?: { kind: 'meeting' | 'review'; title: string };
  /** The last successful read, used when the current one failed. */
  confirmedAt: string;
  locked: boolean;
}

/** An unverified reminder never repeats a title and never claims that the event still takes place. */
export function reminderText(language: ReminderLanguage, facts: ReminderFacts): { title: string; body: string } {
  const text = copy[language];
  const time = (value: Date) => value.toLocaleTimeString(locales[language], { hour: '2-digit', minute: '2-digit' });
  const date = (value: Date) => value.toLocaleDateString(locales[language], { day: 'numeric', month: 'short' });
  const startsAt = new Date(facts.startsAt);
  const running = facts.now.getTime() - startsAt.getTime() >= 60_000;
  const when = (kind: string) => facts.confirmed && running ? text.running(kind, time(startsAt))
    : startsAt.toDateString() === facts.now.toDateString() ? text.today(kind, time(startsAt))
      : text.later(kind, date(startsAt), time(startsAt));
  if (!facts.confirmed) {
    const read = new Date(facts.confirmedAt);
    return { title: when(text.event), body: text.unverified(date(read), time(read)) };
  }
  if (facts.locked) return { title: when(text.event), body: text.details };
  return { title: facts.confirmed.title, body: when(text[facts.confirmed.kind]) };
}
