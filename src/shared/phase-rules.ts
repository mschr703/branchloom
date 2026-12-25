import { obviousTerminalColumnName } from './review-destination';
import type { AgentPreset, Card, Column, ColumnEffort, ProjectSnapshot } from './types';

/** What a column of this device does with a card. Changing it never starts, stops or moves anything. */
export interface PhaseRules {
  /** `auto` is the automatic start saved at the column. `ask` offers the run and waits for the person. */
  start: 'none' | 'ask' | 'auto';
  /** `read-only` narrows every run in this column. A column never widens the rights of an agent. */
  access: 'profile' | 'read-only';
  /**
   * How the card goes on. `project` follows the review column of the project, `stay` leaves it to the person,
   * `move` takes it on after a proven change, `approval` lets it go on only when the person approves.
   */
  next: 'project' | 'stay' | 'move' | 'approval';
  /** The phase after this one, for `move` and `approval`. Empty again when that column is removed. */
  nextColumnId: string | null;
}

/** A card that waits for the person. `entry` names one arrival, so the approval of a start counts once. */
export type PhaseWait =
  | { kind: 'start'; columnId: string; since: string; entry: string; agentId: string }
  | { kind: 'leave'; columnId: string; since: string; sessionId: string };

/** What the person saw when they let a card go on. It does not count for a card that changed since. */
export interface PhaseApproval { cardUpdatedAt: string; /** The last run. On a shared card it can be the one of a member. */ sessionId: string | null }

export interface PhasePreview {
  entry: {
    /** `here`: the card is already in this column. `reference`: it is information, not a task. */
    outcome: 'nothing' | 'asks' | 'starts' | 'here' | 'reference';
    agent: { id: string; name: string; model: string | null; effort: ColumnEffort | null } | null;
    /** The card keeps its own agent instead of following the column. */
    fixed: boolean;
    own: boolean | null;
    /** What would stop the start right now. */
    blockers: string[];
  };
  turnEnd: { outcome: 'stays' | 'waits' } | { outcome: 'moves'; column: { id: string; name: string } };
  leave: { outcome: 'free' } | { outcome: 'approval'; column: { id: string; name: string } | null } | { outcome: 'reviewed'; open: number };
}

/** Rules as a snapshot shows them. Without an entry only the automatic start of the column counts. */
export const columnRules = (rules: Record<string, PhaseRules> | undefined, column: { id: string; autoStart: boolean }): PhaseRules =>
  rules?.[column.id] ?? { start: column.autoStart ? 'auto' : 'none', access: 'profile', next: 'project', nextColumnId: null };

/** Going on needs an approval, going back never does. */
export function wantsApproval(rules: Record<string, PhaseRules> | undefined, columns: readonly Pick<Column, 'id' | 'position'>[], fromId: string, toId: string): boolean {
  const place = (id: string) => columns.find(column => column.id === id)?.position ?? 0;
  return rules?.[fromId]?.next === 'approval' && place(toId) > place(fromId);
}

/** Columns a card can go on to. By itself it never reaches the last column or one that starts an agent. */
export function laterColumns<T extends Pick<Column, 'position' | 'name' | 'autoStart'>>(columns: readonly T[], from: Pick<Column, 'position'>, byItself = false): T[] {
  const later = columns.filter(column => column.position > from.position).sort((a, b) => a.position - b.position);
  return byItself ? later.filter((column, index) => index < later.length - 1 && !column.autoStart && !obviousTerminalColumnName(column.name)) : later;
}

/** Where a card goes once the person lets it go on: the phase of its rule, or simply the next one. */
export function approvalTarget<T extends Pick<Column, 'id' | 'position' | 'name' | 'autoStart'>>(rules: Record<string, PhaseRules> | undefined, columns: readonly T[], fromId: string): T | undefined {
  const from = columns.find(column => column.id === fromId), rule = rules?.[fromId];
  if (!from || rule?.next !== 'approval') return undefined;
  const later = laterColumns(columns, from);
  return later.find(column => column.id === rule.nextColumnId) ?? later[0];
}

/** The approval for one move, bound to the card and the run on screen. Undefined when the move needs none. */
export function moveApproval(snapshot: Pick<ProjectSnapshot, 'phaseRules' | 'phaseRuns' | 'columns' | 'sessions'>, card: Pick<Card, 'id' | 'columnId' | 'updatedAt'>, toId: string): PhaseApproval | undefined {
  if (!wantsApproval(snapshot.phaseRules, snapshot.columns, card.columnId, toId)) return undefined;
  const latest = snapshot.sessions.filter(session => session.cardId === card.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return { cardUpdatedAt: card.updatedAt, sessionId: snapshot.phaseRuns?.[card.id] ?? latest?.id ?? null };
}

/** Only these programs have switches that keep them from changing files. */
export const canOnlyRead = (kind: AgentPreset['kind']): boolean => kind === 'codex' || kind === 'claude';
