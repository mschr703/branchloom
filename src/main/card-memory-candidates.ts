import { createHash } from 'node:crypto';
import { CARD_MEMORY_DECISION_LIMIT, type CardMemoryItem } from '../shared/card-memory';
import { noteTitleKey, wikiLinkTitles } from '../shared/memory-links';
import type { Card } from '../shared/types';
import { knowledgePassage, releasedReferences } from './card-knowledge';
import { isCardReference } from './card-reference-lock';
import { clip, compact, unsafe } from './memory-passage';
import type { StudioStore } from './store';
import { descriptionSearch } from './team-manager-descriptions';

export interface CardMemoryCandidate {
  id: string;
  kind: CardMemoryItem['kind'];
  title: string;
  excerpt: string;
  reason: string;
  updatedAt: string;
  truncated: boolean;
  warning?: string;
  gitCommit?: string;
  revision: string;
}

const MAX_NOTES = 512;
const MAX_BYTES = 2_000_000;
const MAX_ITEMS = 6;
/** Word matches are the weakest reason. Notes keep their room beside them. */
const MAX_WORD_REFERENCES = 3;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const generic = new Set(`aber alle auch aufgabe aufgaben bauen bitte branchloom brauchen damit dass diese dieser dieses durch eine einem einen einer erstellen genau haben jetzt kann karte karten machen mehr muss neue neuen noch oder ohne projekt prüfen soll sollen sowie über umsetzen werden wird wurde nicht
  about agent also build card cards change create from have into make must only please project should task that their this what when which with work would`.split(/\s+/));

const revision = (source: unknown) => createHash('sha256').update(JSON.stringify(source)).digest('hex');

interface NoteHeader { id: string; title: string; bytes: number; linked: number }
interface GitSource { repository: string; commit_hash: string; subject: string; committed_at: string; attached_at: string }
interface QaSummary { id: string; status: string; ended_at: string; content_revision: number | null }
interface DecisionRow {
  id: string; card_id: string; card_revision: number; title: string; question: string;
  answer_id: string; answer: string; answered_at: string; delivered_at: string;
}

/** Only explicit human answers for this exact card revision or a direct prerequisite. No session text. */
function decisions(store: StudioStore, card: Card, relations: ReturnType<typeof prerequisites>) {
  const ids = [...new Set([card.id, ...relations.map(item => item.id)])];
  return store.db.prepare(`SELECT q.id, q.card_id, q.card_revision, c.title, q.question, q.answer_id,
      a.answer, a.created_at AS answered_at, q.delivered_at
    FROM agent_questions q
    JOIN agent_question_answers a ON a.id = q.answer_id AND a.project_id = q.project_id AND a.source = 'user'
    JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id AND c.content_revision = q.card_revision
    JOIN session_card_revisions r ON r.session_id = q.session_id AND r.card_id = q.card_id AND r.content_revision = q.card_revision
    WHERE q.project_id = ? AND q.card_id IN (${ids.map(() => '?').join(', ')}) AND c.archived_at IS NULL
      AND q.delivery = 'delivered' AND q.delivered_at IS NOT NULL
    ORDER BY q.card_id = ? DESC, a.created_at DESC, q.id LIMIT ?`)
    .all(card.projectId, ...ids, card.id, CARD_MEMORY_DECISION_LIMIT + 1) as DecisionRow[];
}

/** Read the three persisted kinds of direct prerequisite. A board column is not evidence of a successful run. */
function prerequisites(store: StudioStore, card: Card) {
  return store.db.prepare(`SELECT d.*, c.content_revision, col.name AS stage FROM (
    SELECT prerequisite_card_id AS id, 'manual' AS origin, created_at FROM card_run_dependencies WHERE child_card_id = ?
    UNION ALL SELECT depends_on_card_id, 'split', created_at FROM card_splits WHERE child_card_id = ?
    UNION ALL SELECT prerequisite_card_id, 'whiteboard', created_at FROM whiteboard_edge_dependencies WHERE child_card_id = ?
  ) d JOIN cards c ON c.id = d.id JOIN columns col ON col.id = c.column_id AND col.project_id = c.project_id
  WHERE c.project_id = ? AND c.id <> ? ORDER BY d.id, d.origin LIMIT 9`)
    .all(card.id, card.id, card.id, card.projectId, card.id) as Array<{
      id: string; origin: string; created_at: string; content_revision: number; stage: string;
    }>;
}

export function cardMemoryCandidates(store: StudioStore, card: Card, prompt: string, query: string): {
  items: CardMemoryCandidate[]; limited: boolean; blocked: number;
} {
  const search = noteTitleKey(compact(query));
  const context = [card.title, card.description, card.planningArea, card.nextStep, prompt].join('\n');
  const references = new Set(wikiLinkTitles(context).map(noteTitleKey));
  const labels = new Set(card.labels.map(noteTitleKey));
  const words = noteTitleKey(context.replace(/\[\[[^\[\]\n]*\]\]/g, ' ')).match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = new Set([...new Set(words)].filter((word) => word.length >= 4 && word.length <= 48 && /\p{L}/u.test(word) && !generic.has(word)).slice(0, 40));
  const ranked: Array<{ score: number; item: CardMemoryCandidate }> = [];
  let blocked = 0;
  let limited = false;
  const relations = prerequisites(store, card);
  const answers = decisions(store, card, relations);
  if (answers.length > CARD_MEMORY_DECISION_LIMIT) { answers.pop(); limited = true; }
  const seenAnswers = new Set<string>();
  for (const row of answers) {
    if (seenAnswers.has(row.answer_id)) continue;
    const title = compact(row.title), question = compact(row.question), answer = compact(row.answer);
    if (search && ![title, question, answer].some(text => noteTitleKey(text).includes(search))) continue;
    if (!uuid.test(row.id) || !uuid.test(row.answer_id) || !title || !question || !answer
      || !Number.isFinite(Date.parse(row.answered_at)) || !Number.isFinite(Date.parse(row.delivered_at))
      || unsafe([row.title, row.question, row.answer, row.answered_at])) { blocked++; continue; }
    // Keep room for explicitly linked notes and direct prerequisites. Search can surface older decisions.
    if (!search && seenAnswers.size >= 2) { limited = true; break; }
    const own = row.card_id === card.id;
    const relation = own ? null : relations.find(item => item.id === row.card_id);
    const short = (text: string, limit: number) => clip(text, limit, search ? noteTitleKey(text).indexOf(search) : 0);
    const prefix = `Frage „${short(question, 160)}“\nAntwort „`;
    const excerpt = prefix + short(answer, 550 - prefix.length - 1) + '“';
    const truncated = question.length > 160 || answer.length > 550 - prefix.length - 1 || title.length > 120;
    ranked.push({ score: (search ? 150 : own ? 530 : 380) - seenAnswers.size, item: {
      id: row.id, kind: 'decision', title: clip(title, 120), excerpt, truncated,
      reason: own ? 'Beantwortete Agentenfrage dieser Karte' : 'Beantwortete Agentenfrage einer direkten Voraussetzung',
      warning: 'Frühere Nutzerantwort. Die Umsetzung ist ungeprüft.',
      updatedAt: row.answered_at, revision: revision([row, relation]),
    } });
    seenAnswers.add(row.answer_id);
  }

  if (!search) {
    const seen = new Set<string>();
    const lastQa = store.db.prepare(`SELECT id, status, ended_at, content_revision FROM card_qa_reports
      WHERE card_id = ? AND project_id = ? ORDER BY ended_at DESC, id DESC LIMIT 1`);
    for (const relation of relations) {
      if (seen.has(relation.id)) continue;
      seen.add(relation.id);
      // An explanation reaches an agent only through its release.
      if (isCardReference(store.db, relation.id)) continue;
      const source = store.card(relation.id);
      const fields = [source.title, source.description, ...source.labels, source.planningArea ?? '', source.nextStep ?? '',
        relation.stage, source.updatedAt];
      if (!uuid.test(source.id) || unsafe(fields)) { blocked++; continue; }
      const status = source.archivedAt ? 'archiviert' : source.completedAt ? 'als erledigt markiert' : 'offen';
      const text = compact(`Frühere Planung (Spalte „${relation.stage}“, ${status}): ${source.description || 'Keine Beschreibung.'}`);
      const title = compact(source.title);
      const qa = lastQa.get(source.id, card.projectId) as QaSummary | undefined;
      const outcome = qa?.status === 'passed' ? 'bestanden' : qa?.status === 'failed' ? 'nicht bestanden' : qa?.status === 'error' ? 'Prüffehler' : '';
      const warning = qa && outcome && Number.isFinite(Date.parse(qa.ended_at))
        ? `Historische QA vom ${new Date(qa.ended_at).toISOString().slice(0, 10)} (UTC): ${outcome}. Aktualität nicht geprüft.`
        : 'Der Planungsstand belegt kein Arbeitsergebnis.';
      ranked.push({ score: 400, item: { id: source.id, kind: 'dependency', title: clip(title, 120), excerpt: clip(text, 550),
        truncated: title.length > 120 || text.length > 550, reason: 'Direkte Voraussetzung dieser Karte',
        warning, updatedAt: source.updatedAt, revision: revision([relation, source, qa]) } });
    }
  }

  const released = releasedReferences(store, card.projectId);
  if (released.limited) limited = true;
  const named = (key: string) => released.items.filter(item => noteTitleKey(item.title) === key).length === 1;
  const byWords = search || !terms.size ? [] : descriptionSearch(released.items.map(item => store.card(item.id)), [...terms].join(' '), '')
    .select(null).chosen.slice(0, MAX_WORD_REFERENCES).map(item => item.id);
  for (const item of released.items) {
    const key = noteTitleKey(item.title), { text, truncated } = knowledgePassage(item), at = byWords.indexOf(item.id);
    const tags = item.labels.map(noteTitleKey);
    const [score, reason] = search
      ? key.includes(search) ? [key === search ? 300 : 200, 'Suchbegriff im Titel']
        // Only the reviewed passage is searched, so nobody chooses a text that stays outside of the run.
        : noteTitleKey(text).includes(search) ? [100, 'Suchbegriff im Text']
        : tags.some(tag => tag.includes(search)) ? [100, 'Suchbegriff im Schlagwort'] : [0, '']
      : references.has(key) && !released.limited && named(key) ? [600, 'Über [[Titel]] verknüpft']
      : tags.some(tag => labels.has(tag)) ? [300, 'Referenz und Karte haben ein gemeinsames Schlagwort']
      : item.area && card.planningArea && noteTitleKey(item.area) === noteTitleKey(card.planningArea) ? [280, 'Gleicher Planungsbereich']
      : at >= 0 ? [250 - at, 'Gemeinsame Begriffe mit Karte oder Auftrag'] : [0, ''];
    if (!score) continue;
    const title = compact(item.title);
    if (!uuid.test(item.id) || unsafe([item.title, item.description])) { blocked++; continue; }
    ranked.push({ score: score as number, item: { id: item.id, kind: 'reference', title: clip(title, 120), excerpt: text,
      reason: reason as string, warning: 'Für das Projekt freigegebene Erklärung. Kein Auftrag.', updatedAt: item.released,
      truncated: truncated || title.length > 120, revision: revision(item) } });
  }

  // The project index bounds the metadata pass. Prioritize direct links before spending the body budget.
  const headers = store.db.prepare(`SELECT id, title, octet_length(body) AS bytes, instr(links_json, ?) AS linked
    FROM notes WHERE project_id = ? ORDER BY updated_at DESC, id LIMIT ?`)
    .all(card.id, card.projectId, MAX_NOTES + 1) as NoteHeader[];
  const complete = headers.length <= MAX_NOTES;
  if (!complete) { headers.pop(); limited = true; }
  const counts = new Map<string, number>();
  for (const { title } of headers) {
    const key = noteTitleKey(title);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const priority = (row: NoteHeader) => search ? Number(noteTitleKey(row.title).includes(search))
    : references.has(noteTitleKey(row.title)) ? 2 : Number(Boolean(row.linked));
  headers.sort((a, b) => priority(b) - priority(a));
  const gitSource = store.db.prepare('SELECT * FROM memory_git_sources WHERE project_id = ? AND note_id = ?');
  // Only expand one hop from an explicit, unique and eligible wiki reference.
  // The referring note is read before indirect targets and is part of their revision.
  const neighbours = new Map<string, { title: string; revision: string }>();
  let remaining = MAX_BYTES;
  for (const header of headers) {
    const key = noteTitleKey(header.title);
    // A clipped catalogue cannot prove that a title identifies a single note.
    const explicit = references.has(key) && complete && counts.get(key) === 1;
    const neighbour = neighbours.get(key);
    if (!search && !explicit && !neighbour && !header.linked && !labels.size && terms.size < 2) continue;
    if (header.bytes > remaining) { limited = true; continue; }
    remaining -= header.bytes;
    const note = store.note(header.id);
    const tags = note.tags.map(noteTitleKey);
    const run = tags.includes('agentenlauf') || /^(?:Branchloom|Jarvis Studio) · Agentenlauf\b/i.test(note.body)
      || /^Agentenlauf:/i.test(note.title);
    if (run && !search && !explicit) continue;
    const title = compact(note.title);
    const text = compact(note.body) || title;
    let score = 0;
    let referringRevision: string | undefined;
    let reason = '';
    let focus = 0;
    if (search) {
      focus = noteTitleKey(text).indexOf(search);
      if (focus < 0 && !key.includes(search) && !tags.some((tag) => tag.includes(search))) continue;
      score = key === search ? 300 : key.includes(search) ? 200 : 100;
      reason = key.includes(search) ? 'Suchbegriff im Titel' : focus >= 0 ? 'Suchbegriff im Text' : 'Suchbegriff im Schlagwort';
    } else if (explicit) {
      score = 600;
      reason = 'Über [[Titel]] verknüpft';
    } else if (note.links.includes(card.id)) {
      score = 500;
      reason = 'Notiz verweist auf diese Karte';
    } else if (neighbour) {
      score = 350;
      referringRevision = neighbour.revision;
      reason = `Verknüpft in „${neighbour.title}“`;
    } else if (tags.some((tag) => labels.has(tag))) {
      score = 300;
      reason = 'Notiz und Karte haben ein gemeinsames Schlagwort';
    } else {
      const hits = new Set<string>();
      for (const word of key.match(/[\p{L}\p{N}]+/gu) ?? []) if (terms.has(word)) hits.add(word);
      const titleHits = hits.size;
      for (const match of noteTitleKey(text).matchAll(/[\p{L}\p{N}]+/gu)) {
        if (!terms.has(match[0])) continue;
        if (hits.size === titleHits) focus = match.index ?? 0;
        hits.add(match[0]);
      }
      if (hits.size < 2) continue;
      score = hits.size + 2 * titleHits;
      reason = `${hits.size} gemeinsame Begriffe mit Karte oder Auftrag`;
    }
    const git = gitSource.get(card.projectId, note.id) as GitSource | undefined;
    if (!uuid.test(note.id) || !title || unsafe([note.title, note.body, ...note.tags, ...note.links, note.updatedAt,
      ...(git ? [git.subject, git.committed_at, git.attached_at] : [])])
      || (git && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(git.commit_hash))) { blocked++; continue; }
    const warning = run ? 'Historische Notiz aus einem Agentenlauf, nachträglich bearbeitbar.' : '';
    const version = revision([note, git, referringRevision]);
    if (!search && explicit && !run) {
      for (const link of wikiLinkTitles(note.body)) {
        const target = noteTitleKey(link);
        if (counts.get(target) === 1 && !neighbours.has(target)) {
          neighbours.set(target, { title: clip(title, 80), revision: version });
        }
      }
    }
    ranked.push({ score, item: { id: note.id, kind: 'note', title: clip(title, 120), excerpt: clip(text, 550, focus),
      reason, updatedAt: note.updatedAt, truncated: title.length > 120 || text.length > 550,
      ...(git ? { gitCommit: git.commit_hash } : {}), ...(warning ? { warning } : {}), revision: version } });
  }
  ranked.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
  return { items: ranked.slice(0, MAX_ITEMS).map(({ item }) => item), limited: limited || ranked.length > MAX_ITEMS, blocked };
}
