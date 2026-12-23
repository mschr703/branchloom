import type Database from 'better-sqlite3';
import { labelKey, PROJECT_LABEL_REFUSED } from '../shared/project-labels';
import { checkedTeamLabelCommand, type TeamLabel, type TeamLabelReceipt } from '../shared/team-labels';
import { deleteProjectLabel, projectLabelList, saveProjectLabel } from './project-labels';
import type { StudioStore } from './store';
import { assertCardPlanningIdle, requireTeamProjectCapability } from './team-workspace';

const sharedLabels = (db: Database.Database, projectId: string) => projectLabelList(db, projectId).filter(label => label.shared);
const cardLabelNames = (json: string): string[] => { try { return JSON.parse(json) as string[]; } catch { return []; } };

/** Refuses an unknown or private label without saying which of the two it is. */
export function sharedLabelNames(db: Database.Database, projectId: string, ids: readonly string[]): string[] {
  const shared = sharedLabels(db, projectId);
  return ids.map(id => shared.find(label => label.id === id)?.name ?? (() => { throw Error(PROJECT_LABEL_REFUSED.changed); })());
}

/** What a card shows in the team: only the labels that were shared one by one. */
export function sharedCardLabels(db: Database.Database, projectId: string, cardIds: readonly string[]): Map<string, string[]> {
  const shared = new Set(sharedLabels(db, projectId).map(label => labelKey(label.name))), wanted = new Set(cardIds);
  if (!shared.size) return new Map();
  const rows = db.prepare("SELECT id, labels_json FROM cards WHERE project_id = ? AND archived_at IS NULL AND labels_json <> '[]'")
    .all(projectId) as { id: string; labels_json: string }[];
  return new Map(rows.filter(row => wanted.has(row.id)).map(row => [row.id, cardLabelNames(row.labels_json).filter(name => shared.has(labelKey(name)))]));
}

/** Archived cards are only counted for those who may change the labels. */
export const teamLabelCatalog = (db: Database.Database, projectId: string, manages: boolean): TeamLabel[] =>
  sharedLabels(db, projectId).map(({ shared: _, ...label }) => manages ? label : { ...label, cards: label.cards - label.stored, stored: 0 });

export function changeTeamLabels(store: StudioStore, credential: string, input: unknown): TeamLabelReceipt & { cardId?: string } {
  const command = checkedTeamLabelCommand(input), { projectId } = command, { db } = store;
  const { changed, full, taken, unavailable } = PROJECT_LABEL_REFUSED;
  return db.transaction(() => {
    const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    const manages = member.role === 'owner' || member.role === 'admin';
    if (member.workspaceId !== command.workspaceId || member.id !== command.expectedMemberId ||
      (!manages && (command.action === 'delete' || command.action === 'save' && command.id !== null))) throw Error('Team action is not permitted.');
    const shared = sharedLabels(db, projectId);

    if (command.action === 'assign') {
      const card = store.card(command.cardId);
      if (card.projectId !== projectId || card.archivedAt) throw Error('Team card is unavailable.');
      const chosen = sharedLabelNames(db, projectId, command.labelIds);
      const known = new Set(shared.map(label => labelKey(label.name))), wanted = new Set(chosen.map(labelKey)), has = new Set(card.labels.map(labelKey));
      // Private labels stay where they are and are not mentioned.
      const next = [...card.labels.filter(name => !known.has(labelKey(name)) || wanted.has(labelKey(name))), ...chosen.filter(name => !has.has(labelKey(name)))];
      const revision = () => db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(card.id) as number;
      if (next.length === card.labels.length && next.every((name, index) => name === card.labels[index])) return { revision: revision() };
      if (revision() !== command.expectedRevision) throw Error(changed);
      if (next.length > 12) throw Error(full);
      assertCardPlanningIdle(db, card.id);
      store.updateCard({ id: card.id, labels: next });
      return { cardId: card.id, revision: revision() };
    }

    if (command.id !== null && !shared.some(label => label.id === command.id)) throw Error(changed);
    if (command.action === 'delete') {
      deleteProjectLabel(db, { projectId, id: command.id, revision: command.revision, cards: command.cards });
      return {};
    }
    const { id, name, color, revision } = command;
    try {
      const { shared: _, ...label } = saveProjectLabel(db, { projectId, id, name, color, revision, shared: true });
      return { label };
    } catch (reason) {
      const hidden = reason instanceof Error && reason.message === taken && !shared.some(label => labelKey(label.name) === labelKey(name));
      throw hidden ? Error(unavailable) : reason;
    }
  }).immediate();
}
