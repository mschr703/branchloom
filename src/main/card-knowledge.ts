import { createHash, randomUUID } from 'node:crypto';
import { KNOWLEDGE_LIMIT, KNOWLEDGE_TEXT, type CardKnowledge, type KnowledgeCard, type KnowledgeRequest } from '../shared/card-knowledge';
import { clip, compact, unsafe } from './memory-passage';
import type { StudioStore } from './store';

/** A team server answers with fixed codes and withholds more texts than this device does for itself. */
export type KnowledgeRules = { changed: string; blocked: (text: { title: string; description: string }) => boolean };
const local: KnowledgeRules = { changed: 'Kartenstand geändert. Prüfe die Auswahl erneut.',
  blocked: ({ title, description }) => unsafe([title, description]) };
const localOnly = 'Referenzen eines Teamprojekts gibst du in der Teamansicht frei.';

type Row = { id: string; title: string; description: string; revision: number; updated: string; marked: string;
  hash: string | null; stamp: string | null; released: string | null };
export interface ReleasedReference { id: string; title: string; description: string; labels: string[]; area: string; stamp: string; released: string }

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
/** A release belongs to one text. Column, priority and other details may change without a new review. */
const textHash = ({ title, description }: { title: string; description: string }) => digest([title, description]);

/** The same passage for the review before a release and for the run that receives it. */
export function knowledgePassage({ title, description }: { title: string; description: string }) {
  const text = compact(description) || compact(title);
  return { text: clip(text, KNOWLEDGE_TEXT), truncated: text.length > KNOWLEDGE_TEXT };
}

/** A card in the trash is always archived as well. */
const visible = 'c.archived_at IS NULL';

function read({ db }: StudioStore, projectId: string, ids: string[], { changed, blocked }: KnowledgeRules): KnowledgeCard[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > KNOWLEDGE_LIMIT || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string')) throw Error(changed);
  const rows = new Map((db.prepare(`SELECT c.id, c.title, c.description, c.content_revision AS revision, c.updated_at AS updated, r.stamp AS marked,
      k.text_hash AS hash, k.stamp, k.created_at AS released
    FROM card_references r JOIN cards c ON c.id=r.id LEFT JOIN card_knowledge k ON k.id=c.id
    WHERE c.project_id=? AND c.id IN (SELECT value FROM json_each(?)) AND ${visible}`).all(projectId, JSON.stringify(ids)) as Row[])
    .map(row => [row.id, row]));
  return ids.map((id): KnowledgeCard => {
    const row = rows.get(id);
    if (!row) throw Error(changed);
    const hidden = blocked(row);
    const { text, truncated } = knowledgePassage(row);
    // The stamp names this state without its text, because every member receives it.
    return { id, title: row.title, stamp: digest([projectId, id, row.revision, row.updated, row.marked, row.stamp]),
      state: hidden ? 'protected' : row.hash === null ? 'open' : row.hash === textHash(row) ? 'released' : 'changed',
      releasedAt: row.released, text: hidden ? null : text, truncated: !hidden && truncated };
  });
}

/** Only the marker changes, never the card. The caller holds the transaction and has checked the access to this project. */
export function changeCardKnowledge(store: StudioStore, input: KnowledgeRequest, rules: KnowledgeRules): CardKnowledge {
  const { projectId } = input, { db } = store;
  if (input.action === 'knowledge') return { projectId, cards: read(store, projectId, input.cardIds, rules) };
  const { action, confirmed, cards } = input;
  if (confirmed !== true || !Array.isArray(cards) || cards.some(card => !card || typeof card.stamp !== 'string') ||
      action !== 'release' && action !== 'withdraw') throw Error(rules.changed);
  const ids = cards.map(card => card.id), current = read(store, projectId, ids, rules);
  if (current.some((card, index) => card.stamp !== cards[index]!.stamp || (action === 'release'
    ? card.state === 'released' || card.state === 'protected' : card.releasedAt === null))) throw Error(rules.changed);
  const save = action === 'release'
    ? db.prepare('INSERT OR REPLACE INTO card_knowledge(id,text_hash,stamp,created_at) VALUES(@id,@hash,@stamp,@now)')
    : db.prepare('DELETE FROM card_knowledge WHERE id=@id');
  const now = new Date().toISOString();
  for (const id of ids) save.run(action === 'release' ? { id, hash: textHash(store.card(id)), stamp: randomUUID(), now } : { id });
  return { projectId, cards: read(store, projectId, ids, rules) };
}

export function localCardKnowledge(store: StudioStore, input: KnowledgeRequest): CardKnowledge {
  const { db } = store;
  return db.transaction((): CardKnowledge => {
    store.project(input.projectId);
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(input.projectId)) throw Error(localOnly);
    return changeCardKnowledge(store, input, local);
  }).immediate();
}

const MAX_RELEASED = 512;

/** Released references whose text is still the reviewed one, the newest release first. */
export function releasedReferences({ db }: StudioStore, projectId: string): { items: ReleasedReference[]; limited: boolean } {
  const rows = db.prepare(`SELECT c.id, c.title, c.description, c.labels_json AS labels, coalesce(c.planning_area,'') AS area,
      k.text_hash AS hash, k.stamp, k.created_at AS released
    FROM card_knowledge k JOIN card_references r ON r.id=k.id JOIN cards c ON c.id=k.id
    WHERE c.project_id=? AND ${visible} ORDER BY k.created_at DESC, k.id LIMIT ?`).all(projectId, MAX_RELEASED + 1) as
    (Omit<ReleasedReference, 'labels'> & { labels: string; hash: string })[];
  return { limited: rows.length > MAX_RELEASED, items: rows.slice(0, MAX_RELEASED).filter(row => row.hash === textHash(row))
    .map(({ hash: _, labels, ...row }) => ({ ...row, labels: JSON.parse(labels) as string[] })) };
}
