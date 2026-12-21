import type { TeamCalendarEvent } from '../shared/team-calendar';
import { validCalendarDate } from '../shared/card-schedule';
import { localDateKey } from './calendar-model';

export type MeetingAction = 'create' | 'move' | 'cancel';
export interface MeetingProposal {
  action: MeetingAction;
  original: TeamCalendarEvent | null;
  kind: TeamCalendarEvent['kind'];
  title: string;
  cardId: string | null;
  participantIds: string[];
  startLocal: string;
  endLocal: string;
}

export function meetingAction(text: string): MeetingAction | undefined {
  if (!/(?:\b(?:termin|teamtermin|meeting|besprechung|terminvorschlag|teammeeting|appointment|réunion|rendez-vous|standup)\b|会议|会面|встреч[ауеи]|совещани[ея])/iu.test(text))
    return;
  if (/absag|sage?.*\bab\b|cancel|annul|取消|отмен/iu.test(text)) return 'cancel';
  if (/verschieb|verschob|verleg|reschedul|move|déplace|reporter|改期|移到|перен/iu.test(text)) return 'move';
  return 'create';
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (minutes: number) => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
const quote = /["„“«「]([^"“”»」\n]{1,160})["“”»」]/u;

function proposedDate(text: string, now: Date) {
  const iso = text.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
  const local = text.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  const explicit = iso ?? (local && [local[3], pad(Number(local[2])), pad(Number(local[1]))].join('-'));
  if (explicit) return validCalendarDate(explicit) ? explicit : '';
  const offset = /übermorgen|day after tomorrow|après-demain|后天|послезавтра/iu.test(text) ? 2
    : /\b(?:morgen|tomorrow|demain)\b|明天|завтра/iu.test(text) ? 1
      : /\b(?:heute|today|aujourd’hui|aujourd'hui)\b|今天|сегодня/iu.test(text) ? 0 : null;
  return offset === null ? '' : localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
}

/** A local, editable suggestion. Only a quoted subject can become a title.
 * No private prompt, model answer, participant guesses or agenda text are forwarded. */
export function meetingProposal(text: string, action: MeetingAction, events: TeamCalendarEvent[],
  context: { projectId: string; memberId: string; cardId?: string | null }, now = new Date()): MeetingProposal | null {
  const title = text.match(quote)?.[1]?.trim() ?? '';
  const matches = action === 'create' ? [] : events.filter(event =>
    event.projectId === context.projectId && !event.cancelledAt && Date.parse(event.endsAt) > now.getTime() &&
    (!context.cardId || context.cardId === event.cardId) && !!title && event.title === title);
  if (action !== 'create' && matches.length !== 1) return null;
  const original = matches[0] ?? null;
  const body = text.replace(quote, '');
  const date = proposedDate(body, now);
  const times = [...body.matchAll(/\b([01]?\d|2[0-3])(?::([0-5]\d)(?!\d)|\s*Uhr\b|\s*点)/giu)]
    .map(match => Number(match[1]) * 60 + Number(match[2] ?? 0));
  const start = times.length <= 2 ? times[0] : undefined;
  const duration = original ? (Date.parse(original.endsAt) - Date.parse(original.startsAt)) / 60_000 : 30;
  const end = start === undefined ? undefined : times[1] ?? start + duration;
  return { action, original, kind: original?.kind ?? (/review|评审|провер/iu.test(text) ? 'review' : 'meeting'),
    title, cardId: original?.cardId ?? context.cardId ?? null,
    participantIds: original?.participantIds ?? [context.memberId],
    startLocal: date + 'T' + (start === undefined ? '' : clock(start)),
    endLocal: date + 'T' + (end === undefined || end >= 1440 ? '' : clock(end)),
  };
}
