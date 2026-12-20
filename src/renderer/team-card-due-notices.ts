import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { validCalendarDate } from '../shared/card-schedule';
import { localDateKey } from './calendar-model';
import { inTeamReminderQuietHours, type TeamReminderAccount } from './team-calendar-reminders';
export { inTeamReminderQuietHours } from './team-calendar-reminders';

const STORAGE_PREFIX = 'branchloom:team-card-due-dismissed:v1:';
const MAX_CONNECTIONS = 12;
const MAX_STORED = 500;
const MAX_VISIBLE = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface TeamCardDueScope { workspaceId: string; projectId: string; memberId: string }
export interface TeamCardDueNotice {
  scope: TeamCardDueScope;
  card: CollaborativeTeamBoard['cards'][number];
  key: string;
  overdue: boolean;
}
export interface TeamCardDueNoticePage { items: TeamCardDueNotice[]; limited: boolean }

function scopeKey(scope: TeamCardDueScope): string {
  if (![scope.workspaceId, scope.projectId, scope.memberId].every((id) => UUID.test(id)))
    throw new Error('Invalid team card reminder scope.');
  return `${STORAGE_PREFIX}${scope.workspaceId}:${scope.projectId}:${scope.memberId}`;
}

function validKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const [id, date, extra] = value.split('@');
  return extra === undefined && UUID.test(id ?? '') && validCalendarDate(date ?? '');
}

function readDismissed(storage: Pick<Storage, 'getItem'> | null, scope: TeamCardDueScope): string[] {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(scopeKey(scope)) ?? 'null');
    return Array.isArray(saved) ? [...new Set(saved.filter(validKey))].slice(-MAX_STORED) : [];
  } catch { return []; }
}

export function dismissTeamCardDueNotice(storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  scope: TeamCardDueScope, key: string): void {
  if (!validKey(key)) return;
  const next = [...new Set([...readDismissed(storage, scope), key])].slice(-MAX_STORED);
  try { storage?.setItem(scopeKey(scope), JSON.stringify(next)); } catch { /* Keep this session usable. */ }
}

function clearDismissed(storage: Pick<Storage, 'removeItem'> | null, scope: TeamCardDueScope): void {
  try { storage?.removeItem(scopeKey(scope)); } catch { /* Revocation still clears visible content. */ }
}

export function dueAssignedTeamCards(board: CollaborativeTeamBoard, scope: TeamCardDueScope,
  dismissed: string[], now = new Date()): TeamCardDueNotice[] {
  const today = localDateKey(now);
  const earliest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14);
  const earliestDate = localDateKey(earliest);
  const excluded = new Set(dismissed);
  return board.cards.filter((card) => card.assigneeMemberId === scope.memberId &&
    !card.completedAt && card.plannedDueDate && validCalendarDate(card.plannedDueDate) &&
    card.plannedDueDate >= earliestDate && card.plannedDueDate <= today &&
    !excluded.has(`${card.id}@${card.plannedDueDate}`))
    .map((card) => ({ scope, card, key: `${card.id}@${card.plannedDueDate}`,
      overdue: card.plannedDueDate! < today }))
    .sort((left, right) => left.card.plannedDueDate!.localeCompare(right.card.plannedDueDate!) ||
      left.card.id.localeCompare(right.card.id));
}

/** A fresh authenticated coordinator read is required before any card title appears. */
export async function loadTeamCardDueNotices(projectId: string, enabled: boolean,
  quiet: { start: string; end: string },
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  now?: Date, account?: TeamReminderAccount): Promise<TeamCardDueNoticePage> {
  if (!enabled || inTeamReminderQuietHours(now ?? new Date(), quiet.start, quiet.end)) return { items: [], limited: false };
  const connections = account ? [account] : await window.studio.teamConnections();
  const settled = await Promise.allSettled(connections.slice(0, MAX_CONNECTIONS).map(async (connection) => {
    const scope = { workspaceId: connection.workspaceId, projectId, memberId: connection.memberId };
    try {
      const workspace = await window.studio.teamWorkspace(connection.workspaceId);
      if (workspace.member.id !== connection.memberId ||
        !workspace.projects.some((project) => project.id === projectId && !project.archived)) {
        clearDismissed(storage, scope);
        return null;
      }
      const board = await window.studio.teamBoard({ workspaceId: connection.workspaceId, projectId,
        expectedMemberId: scope.memberId });
      return { board, scope };
    } catch (reason) {
      if (/access was revoked|not permitted/i.test(reason instanceof Error ? reason.message : String(reason)))
        clearDismissed(storage, scope);
      throw reason;
    }
  }));
  // A coordinator read can cross midnight or the start of quiet hours.
  const delivery = now ?? new Date();
  if (inTeamReminderQuietHours(delivery, quiet.start, quiet.end)) return { items: [], limited: false };
  const successful = settled.flatMap(result => {
    if (result.status !== 'fulfilled' || !result.value) return [];
    const { board, scope } = result.value;
    const items = dueAssignedTeamCards(board, scope, readDismissed(storage, scope), delivery);
    return [{ items, limited: board.truncated || items.length > MAX_VISIBLE }];
  });
  const items = successful.flatMap((value) => value.items)
    .sort((left, right) => left.card.plannedDueDate!.localeCompare(right.card.plannedDueDate!) ||
      left.key.localeCompare(right.key));
  return { items: items.slice(0, MAX_VISIBLE), limited: connections.length > MAX_CONNECTIONS ||
    settled.some((result) => result.status === 'rejected') ||
    successful.some((value) => value.limited) || items.length > MAX_VISIBLE };
}
