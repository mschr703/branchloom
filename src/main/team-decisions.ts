import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DECISION_TEXT, DECISIONS_FOUND, type FoundDecision, type NamedDecision } from '../shared/decisions';
import type { NamedCard } from '../shared/manager-post';
import { RULE_WORDS } from '../shared/rule-suggestions';
import { decisionPost, readDecisionPost, TEAM_DECISION_REASON, teamDecisions, withdrawalPost,
  type DecideForTeam, type DecisionMessage, type DecisionWords, type TeamDecision, type TeamDecisionDraft, type TeamDecisionList, type TeamDecisions, type TeamDecisionScope } from '../shared/team-decision';
import type { TeamDiscussionPage } from '../shared/team-project-discussion';
import { validTopicChange } from '../shared/team-decision-topics';
import type { MatchedCard } from './decisions';
import { clip, compact, unsafe } from './memory-passage';
import { bare, provenCorrection, safe, trimSuggestions } from './rule-suggestions';
import { teamDecisionsPart, type StartPart } from './start-package';
import type { TeamProjectMember, TeamRemoteClient } from './team-remote-client';
import type { ChatCorrection } from './team-rule-suggestions';

type Source = Pick<TeamRemoteClient, 'discussionPage' | 'projectMembers'>;
type Remote = Source & Pick<TeamRemoteClient, 'postProjectMessage' | 'decideTopic'>;

/** Two people at one computer do not share what they saw. */
export const teamDecisionScope = ({ workspaceId, projectId, memberId }: TeamDecisionScope) => createHash('sha256').update(JSON.stringify([workspaceId, projectId, memberId])).digest('hex');
const target = ({ workspaceId, projectId, memberId }: TeamDecisionScope) => ({ workspaceId, projectId, expectedMemberId: memberId });
const decides = ({ role }: TeamProjectMember) => role === 'owner' || role === 'admin';

const SEEN = 500;
const seen = (db: Database.Database, scope: string) => teamDecisions(db.prepare(`SELECT message_id AS id, author_id AS authorId, author_name AS authorName, body, created_at AS createdAt
  FROM team_decisions_seen WHERE scope = ? ORDER BY created_at, rowid`).all(scope) as DecisionMessage[], () => true);

/** What this device knows after a look at the chat. `members` say who may decide where the server does not say it itself. */
export function noteTeamDecisions(db: Database.Database, scope: string, page: Pick<TeamDiscussionPage, 'messages' | 'decisions'>, members: readonly TeamProjectMember[]): TeamDecisionList {
  if (page.decisions?.some(row => row.decides === false)) throw Error('Invalid team decision list.');
  return db.transaction(() => {
    const may = new Set(members.filter(decides).map(({ id }) => id)), rows = page.decisions ?? page.messages.filter(row => row.decides !== false);
    // Where the page reaches back to, it is complete. An older state of the team no longer has what came after it.
    const from = page.decisions || page.messages.length < 100 ? '' : page.messages[0]!.createdAt, there = new Set(rows.map(({ id }) => id));
    const forget = db.prepare('DELETE FROM team_decisions_seen WHERE scope = ? AND message_id = ?');
    for (const id of db.prepare('SELECT message_id FROM team_decisions_seen WHERE scope = ? AND created_at >= ?').pluck().all(scope, from) as string[]) if (!there.has(id)) forget.run(scope, id);
    const add = db.prepare('INSERT OR IGNORE INTO team_decisions_seen (scope, message_id, author_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const { id, authorId, authorName, body, createdAt, topicCardId, decides } of rows) if (topicCardId === null && (page.decisions || (decides ?? may.has(authorId))) && readDecisionPost(body)) add.run(scope, id, authorId, authorName, body, createdAt);
    db.prepare('DELETE FROM team_decisions_seen WHERE rowid IN (SELECT rowid FROM team_decisions_seen WHERE scope = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)').run(scope, SEEN);
    return seen(db, scope);
  }).immediate();
}

interface DraftRow { id: string; answer: string; author: string | null; body: string; reason: string; words: string; replaces_json: string; cards_json: string; created_at: string }
export function openTeamDecisionDrafts(db: Database.Database, scope: string, { current }: TeamDecisionList): TeamDecisionDraft[] {
  return (db.prepare("SELECT * FROM team_decision_drafts WHERE scope = ? AND state = 'open' ORDER BY rowid DESC").all(scope) as DraftRow[]).map(row => ({
    id: row.id, what: row.body, why: row.reason, words: row.words, ...(row.author !== null && { author: row.author }), at: row.created_at, answer: row.answer, cards: JSON.parse(row.cards_json) as NamedCard[],
    replaces: (JSON.parse(row.replaces_json) as string[]).flatMap(id => { const old = current.find(item => item.id === id); return old ? [{ id, what: old.what }] : []; }) }));
}

async function look(db: Database.Database, remote: Source, input: TeamDecisionScope) {
  const page = await remote.discussionPage({ ...target(input), topicCardId: null, decisions: true });
  return { list: noteTeamDecisions(db, teamDecisionScope(input), page, page.decisions ? [] : await remote.projectMembers(target(input))), page };
}
const withDrafts = (db: Database.Database, input: TeamDecisionScope, list: TeamDecisionList): TeamDecisions => ({ ...list, drafts: openTeamDecisionDrafts(db, teamDecisionScope(input), list) });
export async function readTeamDecisions(db: Database.Database, remote: Source, input: TeamDecisionScope): Promise<TeamDecisions> {
  const { list, page } = await look(db, remote, input);
  return { ...withDrafts(db, input, list), ...(page.decisionTopics && { topics: page.decisionTopics }) };
}

/** Without a look at the server. */
export const lastTeamDecisions = (db: Database.Database, input: TeamDecisionScope): TeamDecisions => withDrafts(db, input, seen(db, teamDecisionScope(input)));

const GONE = 'Diese Entscheidung gilt nicht mehr. Sieh dir die aktuellen noch einmal an.';
const holding = (list: TeamDecisionList, id: string) => { const found = list.current.find(item => item.id === id); if (!found) throw new Error(GONE); return found; };

async function keep(send: (body: string) => Promise<unknown>, list: TeamDecisionList, input: DecisionWords & { replaces: readonly string[] }) {
  const what = compact(input.what), why = compact(input.why);
  if (!what || what.length > DECISION_TEXT || why.length > TEAM_DECISION_REASON) throw new Error(`Eine Entscheidung braucht 1 bis ${DECISION_TEXT} Zeichen, ihr Grund höchstens ${TEAM_DECISION_REASON}.`);
  if (unsafe([what, why]) || !safe(what) || why && !safe(why)) throw new Error('Diese Entscheidung nennt vielleicht Zugangsdaten oder private Pfade. Das ganze Team könnte sie lesen.');
  const old: NamedDecision[] = [...new Set(input.replaces)].map(id => holding(list, id)), same = list.current.find(item => bare(item.what) === bare(what));
  // It was said already, perhaps by this very command, whose answer never arrived.
  if (same && !old.some(item => item.id !== same.id)) return;
  await send(decisionPost({ what, why, ...(input.said && { said: input.said }), cards: input.cards, replaces: same && !old.includes(same) ? [same, ...old] : old }));
}

/** Everything a person decides for the team. The list that comes back is the one of the server. */
export async function decideForTeam(db: Database.Database, remote: Remote, input: DecideForTeam): Promise<TeamDecisions> {
  if (input?.action === 'topic') {
    const { change } = input;
    if (!validTopicChange(change)) throw Error('Ungültige Entscheidung.');
    const fields = change.kind === 'ask' ? [change.topic, change.question, ...change.options]
      : change.kind === 'assign' && change.topic ? [change.topic] : [];
    if (unsafe(fields) || !fields.every(safe)) throw Error('Diese Entscheidung nennt vielleicht Zugangsdaten oder private Pfade. Das ganze Team könnte sie lesen.');
    const outcome = await remote.decideTopic(target(input), input.change);
    return { ...await readTeamDecisions(db, remote, input), ...(outcome && { outcome }) };
  }
  if (!input || input.action !== 'keep' && typeof input.id !== 'string' || input.action === 'keep' && (typeof input.what !== 'string' || typeof input.why !== 'string' || !Array.isArray(input.replaces))
    || input.action === 'draft' && (typeof input.keep !== 'boolean' || input.keep && input.what !== undefined && typeof input.what !== 'string')) throw new Error('Ungültige Entscheidung.');
  const scope = teamDecisionScope(input), settle = (id: string, state: 'kept' | 'dismissed') => db.prepare('UPDATE team_decision_drafts SET state = ? WHERE id = ?').run(state, id);
  const { list } = await look(db, remote, input);
  const draft = input.action === 'draft' ? openTeamDecisionDrafts(db, scope, list).find(item => item.id === input.id) : undefined;
  if (input.action === 'draft' && !draft) throw new Error('Dieser Vorschlag ist nicht mehr offen.');
  if (input.action === 'draft' && !input.keep) { settle(input.id, 'dismissed'); return withDrafts(db, input, list); }
  // Whoever may not decide would only write a message that counts for nobody.
  if (!(await remote.projectMembers(target(input))).some(member => member.id === input.memberId && decides(member))) throw new Error('Nur Owner und Admins können für das Team entscheiden.');
  const send = (body: string) => remote.postProjectMessage({ ...target(input), mutationId: randomUUID(), body, topicCardId: null }, false);
  if (input.action === 'keep') await keep(send, list, { what: input.what, why: input.why, cards: [], replaces: input.replaces });
  if (input.action === 'withdraw') await send(withdrawalPost(holding(list, input.id)));
  if (input.action === 'restore') {
    const old = list.replaced.find(item => item.id === input.id);
    if (!old) throw new Error('Diese Entscheidung gilt schon.');
    await keep(send, list, { ...old, replaces: [] });
  }
  if (draft && input.action === 'draft' && input.keep) {
    await keep(send, list, { what: input.what ?? draft.what, why: draft.why, cards: draft.cards, replaces: draft.replaces.map(({ id }) => id), ...(draft.author !== undefined && { said: { by: draft.author, words: draft.words } }) });
    settle(draft.id, 'kept');
  }
  return readTeamDecisions(db, remote, input);
}

/** What the manager read out of an answer. Its cards already are those of the board. */
export type FoundTeamDecision = Omit<FoundDecision, 'cards'> & { cards: NamedCard[] };
/** Belongs into the transaction that saves the answer. */
export function suggestTeamDecisions(db: Database.Database, at: { scope: string; answer: string; now: number }, found: readonly FoundTeamDecision[], said: readonly ChatCorrection[], { current }: TeamDecisionList): void {
  const earlier = db.prepare("SELECT body, words, state FROM team_decision_drafts WHERE scope = ? AND state <> 'kept'").all(at.scope) as { body: string; words: string; state: string }[];
  const add = db.prepare('INSERT INTO team_decision_drafts (id, scope, answer, author, body, reason, words, replaces_json, cards_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const { decision, reason, words, replaces, cards } of found.slice(0, DECISIONS_FOUND)) {
    const what = compact(decision), why = compact(reason), body = bare(what), quote = clip(words, RULE_WORDS);
    // A plain yes answers a question of the manager. It only shows something when nothing else was said.
    const proof = provenCorrection(words, said) ?? (bare(words) ? said.find(({ text }) => bare(text) === bare(words)) : undefined);
    if (!proof || !body || what.length > DECISION_TEXT || !safe(what) || !safe(words) || current.some(known => bare(known.what) === body)
      || earlier.some(before => bare(before.body) === body && (before.state === 'open' || before.words === quote))) continue;
    add.run(randomUUID(), at.scope, at.answer, proof.author ?? null, what, why.length <= TEAM_DECISION_REASON && safe(why) ? why : '', quote,
      JSON.stringify(replaces.filter(id => current.some(known => known.id === id))), JSON.stringify(cards.map(({ id, title }) => ({ id, title }))), new Date(at.now).toISOString());
    earlier.push({ body: what, words: quote, state: 'open' });
  }
  trimSuggestions(db, 'team_decision_drafts', 'scope', at.scope);
}

/** For the start of an agent on a card of the team. Without an answer of the server the ones this device saw last count. */
export async function teamDecisionsFor(db: Database.Database, remote: Source, input: TeamDecisionScope): Promise<(card: MatchedCard) => StartPart | null> {
  let current: TeamDecision[], titles: string[] = [];
  try {
    const { list, page } = await look(db, remote, input);
    current = list.current; titles = page.topicCatalog?.cards?.map(({ title }) => title) ?? [];
  } catch { ({ current } = seen(db, teamDecisionScope(input))); }
  return card => teamDecisionsPart(current, card, '', titles);
}
