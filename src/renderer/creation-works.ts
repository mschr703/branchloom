import { ICONS_WANTED, madeKind, MODELS_WANTED, PICTURES_WANTED, type Creation, type CreationOrder, type CreationRound, type CreationsView, type MadeKind, type Suggestion } from '../shared/creations';
import type { creationPhrases } from './creations-language';
import { languageLocale } from './language';

/** One go at it. Without suggestions it is on its way, or nothing came of it. */
export interface WorkStep extends Pick<CreationOrder, 'id' | 'kind' | 'wish' | 'change' | 'needId'> { round?: CreationRound; order?: CreationOrder; failure?: string }
/** What somebody asked for, with everything that became of it. */
export interface Work { id: string; kind: MadeKind; wish: string; steps: WorkStep[]; /** The card on which an agent built it. */ cardId?: string }
/** How many suggestions there are for something new. */
export const WANTED = { icon: ICONS_WANTED, picture: PICTURES_WANTED, model: MODELS_WANTED, map: MODELS_WANTED } as const satisfies Record<MadeKind, number>;
export const running = ({ steps }: Work): CreationOrder[] => steps.flatMap(({ order, failure }) => order && failure === undefined ? [order] : []);
export const isBuilt = (kind: MadeKind): boolean => kind === 'model' || kind === 'map';

/** The latest work comes first, and what agents built on cards below everything that somebody asked for. It goes by when somebody asked, so nothing moves when an agent is done. */
export function worksOf({ rounds, asking = [], failed = [] }: Pick<CreationsView, 'rounds' | 'asking' | 'failed'>): Work[] {
  const works = new Map<string, Work>(), when = ({ since }: { since?: string }) => since ? Date.parse(since) : 0;
  const steps = [
    ...rounds.flatMap(round => round.icons[0] ? [{ ...round, kind: madeKind(round.icons[0]), round }] : []),
    ...failed.map(({ failure, ...order }) => ({ ...order, order, failure })), ...asking.map(order => ({ ...order, order })),
  ].sort((one, other) => when(one) - when(other));
  for (const { of, ...step } of steps) {
    const id = of ?? step.id, work = works.get(id) ?? { id, kind: step.kind, wish: step.wish, steps: [] };
    works.delete(id);
    works.set(id, { ...work, steps: [...work.steps, step] });
  }
  const all = [...works.values()].reverse().map(work => { const cardId = work.steps.flatMap(({ round }) => round?.cardId ?? [])[0]; return cardId ? { ...work, cardId } : work; });
  return [...all.filter(({ cardId }) => !cardId), ...all.filter(({ cardId }) => cardId)];
}

const MINUTE = 60_000, HOUR = 60, DAY = 24 * HOUR;
/** From this share of the usual time on it can be there any moment, and from this one on it takes unusually long. */
const SOON = .8, LATE = 1.5;
type Speech = ReturnType<typeof creationPhrases.speak>;

/** Nothing within the first minute. */
function ago({ language }: Speech, since: string, now: number): string | undefined {
  const minutes = Math.floor((now - Date.parse(since)) / MINUTE), format = new Intl.RelativeTimeFormat(languageLocale(language), { numeric: 'auto', style: 'short' });
  if (!(minutes >= 1)) return;
  return minutes < HOUR ? format.format(-minutes, 'minute') : minutes < DAY ? format.format(-Math.floor(minutes / HOUR), 'hour') : format.format(-Math.floor(minutes / DAY), 'day');
}
/** As exact as somebody would say it. */
function lasts({ language }: Speech, seconds: number): string {
  const short = seconds < 90, value = short ? Math.max(10, Math.round(seconds / 10) * 10) : Math.round(seconds / 60);
  return new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit: short ? 'second' : 'minute', unitDisplay: 'short' }).format(value);
}
/** Only what this device measured before. Without that nobody can say how long it takes. */
function expected(t: Speech, { since, usual }: CreationOrder, now: number): string | undefined {
  if (!usual) return;
  const share = (now - Date.parse(since)) / 1_000 / Math.max(10, usual.seconds);
  return share > LATE ? t('dauert länger als sonst') : share >= SOON ? t('müsste gleich fertig sein') : t(usual.runs < 3 ? 'zuletzt {0}' : 'meist etwa {0}', lasts(t, usual.seconds));
}

/** How it stands with a piece of work. Something on its way counts more than what went wrong before. */
export function aboutWork(work: Work, now: number, t: Speech): { state: 'running' | 'failed' | 'done'; words: string[] } {
  const order = running(work).at(-1), last = work.steps.at(-1)!;
  if (order) {
    const since = ago(t, order.since, now), expects = expected(t, order, now);
    return { state: 'running', words: [since ? t('Angefangen {0}', since) : t('Gerade angefangen'), ...expects ? [expects] : []] };
  }
  if (last.failure !== undefined) return { state: 'failed', words: [t('Hat nicht geklappt')] };
  const at = last.round?.at, since = at && ago(t, at, now);
  return { state: 'done', words: [since ? t('Fertig {0}', since) : t(at ? 'Gerade fertig geworden' : 'Fertig')] };
}

/** What an agent can go on from: an icon as it was drawn, a model as it was built, or any picture that lies on this device, also one that somebody took themselves. */
export const improvable = ({ id, kind, name, svg, model, file, here }: Creation): Suggestion | undefined => svg ? { id, name, svg } : model !== undefined ? { id, name, model, ...(kind === 'map' && { map: true as const }) } : kind === 'picture' && file && here ? { id, name, file } : undefined;
/** A suggestion or something from the collection. Nothing once it is gone. */
export function basisOf({ rounds, collection }: Pick<CreationsView, 'rounds' | 'collection'>, id: string | undefined): Suggestion | undefined {
  const kept = collection.find(item => item.id === id);
  return rounds.flatMap(({ icons }) => icons).find(icon => icon.id === id) ?? (kept && improvable(kept));
}
