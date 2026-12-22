import type { LanguagePreference } from './language';
import type { ManagerSignal } from './team-manager-attention';

/** Suggestions a person may set aside. Questions, failures, blockers and changed agreements always stay visible. */
export const routineHint = (signal: ManagerSignal) => ['duplicate', 'related', 'handoff', 'check'].includes(signal.kind);
export const HINT_LATER = 24 * 60 * 60 * 1000;
const LIMIT = 500;

type Scope = { workspaceId: string; projectId: string; memberId: string };
/** Cause to the time it returns. 0 stays hidden until the cause itself changes. */
export type HiddenHints = Record<string, number>;
const keyOf = (scope: Scope) => 'branchloom:manager-hints:v1:' + [scope.workspaceId, scope.projectId, scope.memberId].map(encodeURIComponent).join('/');

/** Two mixed 32-bit halves. Only a local marker, so project text never has to be stored. */
function digest(text: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}

/** What the suggestion is about. A new date or priority on a card is no new cause, other cards, titles, runs or reasons are. */
export function hintCause(signal: ManagerSignal): string | null {
  if (!routineHint(signal)) return null;
  const { id, kind, reason, cards, proposal, group } = signal;
  return digest(JSON.stringify([kind, id, reason, cards.map(card => [card.id, card.title]), proposal?.agreement ?? null,
    group?.runs.map(run => [run.cardId, run.runId, run.state]) ?? null]));
}

export function readManagerHints(storage: Pick<Storage, 'getItem'> | null, scope: Scope, now: number): HiddenHints {
  try {
    const value: unknown = JSON.parse(storage?.getItem(keyOf(scope)) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, until]) => until === 0 || (Number.isSafeInteger(until) && until > now)));
  } catch { return {}; }
}

export function saveManagerHint(storage: Pick<Storage, 'getItem' | 'setItem'> | null, scope: Scope, causes: string[],
  action: 'later' | 'hide' | 'show', now: number): HiddenHints {
  const hidden = readManagerHints(storage, scope, now);
  for (const cause of causes) {
    delete hidden[cause];
    if (action !== 'show') hidden[cause] = action === 'hide' ? 0 : now + HINT_LATER;
  }
  const next = Object.fromEntries(Object.entries(hidden).slice(-LIMIT));
  try { storage?.setItem(keyOf(scope), JSON.stringify(next)); } catch { /* The current session still keeps the choice. */ }
  return next;
}

export const hintLabels: Record<LanguagePreference, { later: string; hide: string; allLater: string; allHide: string; laterHint: string;
  hideHint: string; restore: (count: number) => string; empty: string }> = {
  de: { later: 'Später', hide: 'Ausblenden', allLater: 'Alle später', allHide: 'Alle ausblenden', laterHint: 'In 24 Stunden erneut zeigen',
    hideHint: 'Erst wieder zeigen, wenn sich der Anlass ändert', restore: count => count + ' wieder anzeigen', empty: 'Keine offenen Hinweise.' },
  en: { later: 'Later', hide: 'Hide', allLater: 'All later', allHide: 'Hide all', laterHint: 'Show again in 24 hours',
    hideHint: 'Show again only when the cause changes', restore: count => 'Show ' + count + ' again', empty: 'No open notices.' },
  fr: { later: 'Plus tard', hide: 'Masquer', allLater: 'Tout plus tard', allHide: 'Tout masquer', laterHint: 'Réafficher dans 24 heures',
    hideHint: 'Réafficher seulement si la cause change', restore: count => 'Réafficher ' + count, empty: 'Aucun signalement en attente.' },
  'zh-CN': { later: '稍后', hide: '隐藏', allLater: '全部稍后', allHide: '全部隐藏', laterHint: '24 小时后再次显示',
    hideHint: '仅在原因变化时再次显示', restore: count => '重新显示 ' + count + ' 条', empty: '没有待处理的提示。' },
  ru: { later: 'Позже', hide: 'Скрыть', allLater: 'Все позже', allHide: 'Скрыть все', laterHint: 'Показать снова через 24 часа',
    hideHint: 'Показать снова, только если изменится причина', restore: count => 'Показать снова: ' + count, empty: 'Нет открытых уведомлений.' },
};
