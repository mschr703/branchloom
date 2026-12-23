import type Database from 'better-sqlite3';
// Yjs exports a CommonJS entry for Electron's main-process build.
const Y = require('yjs') as typeof import('yjs', { with: { 'resolution-mode': 'require' } });
import { ARCHIVE_CHANGED, ARCHIVE_INVALID } from '../shared/team-card-archive';
import { DESCRIPTION_MAX, type DescriptionAccept, type DescriptionReceipt, type DescriptionRequest, type DescriptionReview,
  type DescriptionTarget, type DescriptionVersion, type DescriptionVersionQuery, type DescriptionVersionText } from '../shared/team-card-description';
import type { StudioStore } from './store';
import { ARCHIVE_DENIED, requireArchiveManager } from './team-card-archive';
import { READ_DESCRIPTION, withheldCardDescription } from './team-card-brief';
import { clearTeamCardDraft } from './team-card-draft';
import { assertCardPlanningIdle, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const VERSIONS = 20;
const shown = (text: string) => withheldCardDescription(text) ? null : text;

/** Comparing needs the right to read the approved text. Whoever may not read it cannot approve its replacement either. */
function reader(db: Database.Database, credential: string, { projectId, workspaceId, expectedMemberId }: DescriptionTarget) {
  const actor = requireTeamProjectCapability(db, credential, projectId, READ_DESCRIPTION);
  if (actor.id !== expectedMemberId || actor.workspaceId !== workspaceId) throw Error(ARCHIVE_DENIED);
  return actor;
}

function openCard(db: Database.Database, { projectId, cardId }: DescriptionTarget) {
  const card = db.prepare(`SELECT c.description,c.content_revision AS revision,d.state,COALESCE(d.revision,0) AS draftRevision
    FROM cards c LEFT JOIN team_card_drafts d ON d.card_id=c.id
    WHERE c.id=? AND c.project_id=? AND c.archived_at IS NULL`).get(cardId, projectId) as
    { description: string; revision: number; state: Buffer | null; draftRevision: number } | undefined;
  if (!card) throw Error(ARCHIVE_CHANGED);
  const document = new Y.Doc();
  try {
    if (card.state) Y.applyUpdate(document, card.state);
    return { current: card.description, revision: card.revision, draftRevision: card.draftRevision,
      proposed: document.getText('body').toString() };
  } finally { document.destroy(); }
}

function locked(db: Database.Database, cardId: string): boolean {
  try { assertCardPlanningIdle(db, cardId); return false; } catch { return true; }
}

function review(db: Database.Database, credential: string, input: DescriptionTarget): DescriptionReview {
  const { workspaceId, projectId, expectedMemberId, cardId } = input;
  const actor = reader(db, credential, input);
  const card = openCard(db, input);
  const authors = db.prepare(`SELECT DISTINCT m.display_name FROM team_card_draft_mutations d JOIN team_members m ON m.id=d.actor_id
    WHERE d.card_id=? AND d.project_id=? AND d.changed=1 AND d.revision>
      (SELECT COALESCE(MAX(draft_revision),0) FROM team_card_descriptions WHERE card_id=d.card_id)
    ORDER BY m.display_name COLLATE NOCASE LIMIT 50`).pluck().all(cardId, projectId) as string[];
  const versions = db.prepare(`SELECT v.mutation_id AS id,m.display_name AS actorName,v.created_at AS createdAt
    FROM team_card_descriptions v JOIN team_members m ON m.id=v.actor_id
    WHERE v.card_id=? AND v.project_id=? ORDER BY v.committed_revision DESC LIMIT ?`).all(cardId, projectId, VERSIONS) as DescriptionVersion[];
  const manages = (actor.role === 'owner' || actor.role === 'admin') &&
    (['manage_task', 'accept_plan'] as const).every(right => teamMemberHasProjectCapability(db, actor.id, projectId, right));
  return { workspaceId, projectId, expectedMemberId, cardId, revision: card.revision, draftRevision: card.draftRevision,
    current: shown(card.current), proposed: shown(card.proposed), authors, locked: locked(db, cardId), mayAccept: manages, versions };
}

function version(db: Database.Database, credential: string, input: DescriptionVersionQuery): DescriptionVersionText {
  const { workspaceId, projectId, expectedMemberId, cardId, versionId } = input;
  reader(db, credential, input);
  openCard(db, input);
  const previous = db.prepare('SELECT previous FROM team_card_descriptions WHERE workspace_id=? AND project_id=? AND card_id=? AND mutation_id=?')
    .pluck().get(workspaceId, projectId, cardId, versionId) as string | undefined;
  if (previous === undefined) throw Error(ARCHIVE_CHANGED);
  return { workspaceId, projectId, expectedMemberId, cardId, versionId, text: shown(previous) };
}

/** Takes the text from the stored draft at exactly the compared state. A device never sends the text it wants approved. */
function accept(store: StudioStore, credential: string, input: DescriptionAccept): DescriptionReceipt {
  const { db } = store;
  const { workspaceId, projectId, cardId, mutationId, expectedRevision, expectedDraftRevision } = input;
  requireArchiveManager(db, credential, projectId);
  const actor = reader(db, credential, input);
  const payload = JSON.stringify({ expectedRevision, expectedDraftRevision });
  const prior = db.prepare(`SELECT actor_id,project_id,card_id,command,payload_json,committed_revision FROM team_card_commands
    WHERE workspace_id=? AND mutation_id=?`).get(workspaceId, mutationId) as { actor_id: string; project_id: string;
      card_id: string; command: string; payload_json: string; committed_revision: number } | undefined;
  if (prior) {
    if (prior.actor_id !== actor.id || prior.project_id !== projectId || prior.card_id !== cardId ||
        prior.command !== 'card_description' || prior.payload_json !== payload) throw Error(ARCHIVE_CHANGED);
    return { cardId, mutationId, revision: prior.committed_revision, repeated: true };
  }
  const card = openCard(db, input);
  if (card.revision !== expectedRevision || card.draftRevision !== expectedDraftRevision) throw Error(ARCHIVE_CHANGED);
  if (!card.proposed.trim() || card.proposed === card.current || card.proposed.length > DESCRIPTION_MAX ||
      withheldCardDescription(card.proposed) || withheldCardDescription(card.current)) throw Error(ARCHIVE_INVALID);
  assertCardPlanningIdle(db, cardId);
  store.updateCard({ id: cardId, description: card.proposed });
  clearTeamCardDraft(db, cardId);
  const revision = db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO team_card_descriptions
    (workspace_id,mutation_id,project_id,card_id,actor_id,previous,draft_revision,committed_revision,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(workspaceId, mutationId, projectId, cardId, actor.id, card.current, expectedDraftRevision, revision, now);
  db.prepare(`INSERT INTO team_card_commands
    (workspace_id,mutation_id,actor_id,project_id,card_id,command,payload_json,base_revision,committed_revision,created_at)
    VALUES(?,?,?,?,?,'card_description',?,?,?,?)`)
    .run(workspaceId, mutationId, actor.id, projectId, cardId, payload, expectedRevision, revision, now);
  return { cardId, mutationId, revision, repeated: false };
}

export function handleTeamCardDescription(store: StudioStore, credential: string, input: DescriptionRequest):
  DescriptionReview | DescriptionVersionText | DescriptionReceipt {
  const { db } = store;
  if (input.action === 'accept') return db.transaction(() => accept(store, credential, input)).immediate();
  return db.transaction(() => input.action === 'review' ? review(db, credential, input) : version(db, credential, input))();
}
