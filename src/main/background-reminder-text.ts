import type { ReminderLanguage } from '../shared/background-reminders';
import type { TeamEventChange } from '../shared/team-reminder-rules';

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
  cancelled(kind: string, was: string): string;
  moved(kind: string, now: string, was: string): string;
  /** Without a date, the time belongs to the day that was just named. */
  moment(date: string | null, time: string): string;
  day: string;
}

const copy: Record<ReminderLanguage, Copy> = {
  de: { meeting: 'Meeting', review: 'Review', event: 'Teamtermin',
    today: (kind, time) => `${kind} um ${time} Uhr`,
    later: (kind, date, time) => `${kind} am ${date}, ${time} Uhr`,
    running: (kind, time) => `${kind} läuft seit ${time} Uhr`,
    details: 'Einzelheiten stehen in Branchloom.',
    unverified: (date, time) => `Zuletzt bestätigt am ${date}, ${time} Uhr. Der aktuelle Stand ließ sich nicht prüfen.`,
    cancelled: (kind, was) => `Abgesagt: ${kind}, ${was}`, moved: (kind, now, was) => `Verschoben: ${kind}, ${now} statt ${was}`,
    moment: (date, time) => `${date ? `${date}, ` : ''}${time} Uhr`, day: 'heute' },
  en: { meeting: 'Meeting', review: 'Review', event: 'Team event',
    today: (kind, time) => `${kind} at ${time}`,
    later: (kind, date, time) => `${kind} on ${date}, ${time}`,
    running: (kind, time) => `${kind} started at ${time}`,
    details: 'Open Branchloom for details.',
    unverified: (date, time) => `Last confirmed on ${date}, ${time}. The current status could not be checked.`,
    cancelled: (kind, was) => `Cancelled: ${kind}, ${was}`, moved: (kind, now, was) => `Moved: ${kind}, ${now} instead of ${was}`,
    moment: (date, time) => `${date ? `${date}, ` : ''}${time}`, day: 'today' },
  fr: { meeting: 'Réunion', review: 'Revue', event: 'Événement d’équipe',
    today: (kind, time) => `${kind} à ${time}`,
    later: (kind, date, time) => `${kind} le ${date} à ${time}`,
    running: (kind, time) => `${kind} en cours depuis ${time}`,
    details: 'Les détails se trouvent dans Branchloom.',
    unverified: (date, time) => `Dernière confirmation le ${date} à ${time}. L’état actuel n’a pas pu être vérifié.`,
    cancelled: (kind, was) => `Annulation : ${kind}, ${was}`, moved: (kind, now, was) => `Nouvel horaire : ${kind}, ${now} (avant : ${was})`,
    moment: (date, time) => `${date ? `${date} à ` : ''}${time}`, day: 'aujourd’hui' },
  'zh-CN': { meeting: '会议', review: '评审', event: '团队日程',
    today: (kind, time) => `${kind}将于 ${time} 开始`,
    later: (kind, date, time) => `${kind}将于 ${date} ${time} 开始`,
    running: (kind, time) => `${kind}已于 ${time} 开始`,
    details: '请在 Branchloom 中查看详情。',
    unverified: (date, time) => `上次确认时间：${date} ${time}。暂时无法核实当前状态。`,
    cancelled: (kind, was) => `已取消：${kind}，${was}`, moved: (kind, now, was) => `时间已更改：${kind}，${now}，原为 ${was}`,
    moment: (date, time) => `${date ? `${date} ` : ''}${time}`, day: '今天' },
  ru: { meeting: 'Встреча', review: 'Проверка', event: 'Событие команды',
    today: (kind, time) => `${kind} в ${time}`,
    later: (kind, date, time) => `${kind}: ${date}, ${time}`,
    running: (kind, time) => `${kind} идёт с ${time}`,
    details: 'Подробности в Branchloom.',
    unverified: (date, time) => `Последнее подтверждение: ${date}, ${time}. Текущее состояние проверить не удалось.`,
    cancelled: (kind, was) => `Отмена. ${kind}, ${was}`, moved: (kind, now, was) => `Новое время. ${kind}, ${now} вместо ${was}`,
    moment: (date, time) => `${date ? `${date}, ` : ''}${time}`, day: 'сегодня' },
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

const clock = (language: ReminderLanguage) => ({
  time: (value: Date) => value.toLocaleTimeString(locales[language], { hour: '2-digit', minute: '2-digit' }),
  date: (value: Date, year = false) => value.toLocaleDateString(locales[language], { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }) }),
});

/** Only a current, authorized read leads to this text. A locked screen shows no title. */
export function changeText(language: ReminderLanguage, { event, was, now, locked }: TeamEventChange & { now: Date; locked: boolean }):
  { title: string; body: string } {
  const text = copy[language], { time, date } = clock(language), before = new Date(was), start = new Date(event.startsAt);
  const year = before.getFullYear() !== start.getFullYear();
  const at = (value: Date) => text.moment(value.toDateString() === now.toDateString() ? text.day : date(value, year), time(value));
  const kind = locked ? text.event : text[event.kind];
  const change = event.cancelledAt ? text.cancelled(kind, at(before)) : text.moved(kind, at(start),
    before.toDateString() === start.toDateString() ? text.moment(null, time(before)) : at(before));
  return locked ? { title: change, body: text.details } : { title: event.title, body: change };
}

/** An unverified reminder never repeats a title and never claims that the event still takes place. */
export function reminderText(language: ReminderLanguage, facts: ReminderFacts): { title: string; body: string } {
  const text = copy[language], { time, date } = clock(language);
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
