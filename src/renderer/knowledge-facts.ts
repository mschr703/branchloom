import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { openQuestions } from '../shared/card-questions';
import { findCard } from '../shared/manager-post';
import type { TeamDecisionScope } from '../shared/team-decision';
import type { ProjectSnapshot } from '../shared/types';
import { fold } from './knowledge-atlas';
import { rankSources } from './knowledge-search';

export const factKinds = ['goal', 'rule', 'decision', 'question', 'evidence'] as const;
export type FactKind = typeof factKinds[number];
export type FactState = 'current' | 'open' | 'draft' | 'replaced' | 'disabled' | 'reached' | 'located' | 'outdated';
type Source = 'goalPlan' | 'plan' | 'diff' | 'starter' | 'correction' | 'note' | 'answer' | 'proposal' | 'card' | 'run' | 'discussion' | 'agentRules';
type CardLink = { id: string; title: string };
export interface KnowledgeFact {
  id: string; kind: FactKind; state: FactState; title: string;
  source: Source; date: string; revision?: number; by?: string;
  reason?: string; detail?: string; successor?: string;
  cards: CardLink[]; noteId?: string; runId?: string;
  /** A missing card is not evidence that the whole project is affected. */
  projectWide?: boolean; topic?: string;
}
export interface KnowledgeFacts { items: KnowledgeFact[]; partial: boolean; questionLimit?: boolean }

export function matchingFacts(items: KnowledgeFact[], query: string): KnowledgeFact[] {
  if (!query.trim()) return items;
  return rankSources(items.map(node => ({ node, title: fold(node.title), all: fold([node.title, node.reason, node.detail, node.topic,
    node.by, ...node.cards.map(card => card.title)].join('\n')) })), query);
}

export function temporaryFailure(error: unknown): boolean {
  if (/\b(?:401|403)\b/i.test(String(error))) return false;
  return /Coordinator is unavailable|HTTP 5\d\d|worker is unavailable|network error|fetch failed|ECONNREFUSED|ETIMEDOUT/i.test(String(error));
}

function collection(team = false) {
  const items: KnowledgeFact[] = [];
  let partial = false;
  async function read<T>(request: () => Promise<T>): Promise<T | undefined> {
    try { return await request(); }
    catch (error) {
      // A denied team read invalidates all parallel answers for the reader, even successful ones.
      if (team && !temporaryFailure(error)) throw error;
      partial = true;
      return undefined;
    }
  }
  function finish(questionLimit = false): KnowledgeFacts {
    const order: Record<FactState, number> = { current: 0, open: 1, located: 2, reached: 3, draft: 4, disabled: 5, replaced: 6, outdated: 7 };
    return { partial, questionLimit, items: items.sort((a, b) => order[a.state] - order[b.state] || b.date.localeCompare(a.date)) };
  }
  return { items, read, finish };
}

/** The local project only. Every card reference must still belong to this snapshot. */
export async function localFacts(snapshot: ProjectSnapshot, active: () => boolean): Promise<KnowledgeFacts> {
  const projectId = snapshot.project.id, { items, read, finish } = collection();
  const cards = new Map(snapshot.cards.filter(card => card.projectId === projectId).map(({ id, title }) => [id, { id, title }]));
  const notes = new Map(snapshot.notes.filter(note => note.projectId === projectId).map(note => [note.id, note]));
  const sessions = new Map(snapshot.sessions.filter(run => run.projectId === projectId).map(run => [run.id, run.cardId]));
  const linked = (ids: string[]) => ids.flatMap(id => cards.get(id) ?? []);
  for (const goal of snapshot.goals ?? []) {
    const confirmed = goal.cards.length > 0;
    items.push({ id: 'goal:' + goal.id, kind: 'goal', title: goal.title, source: 'goalPlan', detail: [goal.text, ...goal.signs].filter(Boolean).join('\n'),
      state: goal.reachedAt ? 'reached' : goal.draft && !confirmed ? 'draft' : 'current', date: goal.reachedAt ?? goal.createdAt,
      cards: linked(goal.cards.map(card => card.cardId)) });
  }
  const [decisions, rules, questions] = await Promise.all([
    read(() => window.studio.projectDecisions(projectId)), read(() => window.studio.reviewRules(projectId)),
    read(() => window.studio.agentQuestions(projectId)),
  ]);
  if (!active()) return finish();
  for (const rule of rules ?? []) if (rule.projectId === projectId) items.push({
    id: 'rule:' + rule.id, kind: 'rule', state: rule.enabled ? 'current' : 'disabled', title: rule.body, detail: rule.sourceLabel,
    source: rule.sourceKind, date: rule.updatedAt, cards: [], projectWide: true,
  });
  for (const group of ['current', 'replaced'] as const) for (const decision of decisions?.[group] ?? []) {
    const note = decision.kind === 'note' && notes.get(decision.id);
    items.push({ id: 'decision:' + decision.id, kind: 'decision', state: group, title: decision.what, source: decision.kind,
      reason: decision.why, detail: decision.question ?? decision.words, date: note ? note.updatedAt : decision.at,
      successor: decision.replaced?.by?.what, noteId: note ? note.id : undefined, cards: linked(decision.cards.map(card => card.id)) });
  }
  for (const draft of decisions?.drafts ?? []) if (draft.projectId === projectId) items.push({
    id: 'draft:' + draft.id, kind: 'decision', state: 'draft', title: draft.what, source: 'proposal', reason: draft.why, detail: draft.words,
    date: draft.at, cards: linked(draft.cards.map(card => card.id)),
  });
  for (const q of questions ?? []) if (q.projectId === projectId && cards.has(q.cardId) && !q.answerId) items.push({
    id: 'ask:' + q.id, kind: 'question', state: q.receivable || q.paused || q.ended ? 'open' : 'outdated',
    title: q.question, source: 'run', date: q.askedAt, by: q.agentName, revision: q.cardRevision,
    cards: linked([q.cardId]), runId: !sessions.has(q.sessionId) || sessions.get(q.sessionId) === q.cardId ? q.sessionId : undefined,
  });
  // Restrict per-card IPC to cards explicitly identified in the snapshot.
  for (const [id, card] of cards) {
    if (!active()) break;
    if (snapshot.cardQuestions?.[id]) {
      const result = await read(() => window.studio.cardQuestions({ action: 'read', projectId, cardId: id }));
      if (result?.cardId === id) for (const q of openQuestions(result.questions)) items.push({
        id: 'question:' + q.id, kind: 'question', state: 'open', title: q.text, detail: q.options.join('\n'), source: 'card', date: '', cards: [card],
      });
    }
    // The snapshot shows only the latest 200 sessions, but the per-card receipt still carries the run ID.
    const count = snapshot.proofCounts?.[id], sessionId = count?.sessionId;
    if (!active() || !sessionId || !count?.shown || sessions.has(sessionId) && sessions.get(sessionId) !== id) continue;
    const proof = await read(() => window.studio.cardProof(id));
    if (proof?.sessionId !== sessionId || proof.outdated) continue;
    for (const [index, point] of proof.points.entries()) if (point.state === 'shown') items.push({
      id: 'proof:' + sessionId + ':' + index, kind: 'evidence', state: 'located', title: point.text, source: 'run', date: proof.at,
      by: proof.agentName, runId: sessionId, cards: [card], detail: [point.where, point.words].filter(Boolean).join('\n'),
    });
  }
  return finish((questions?.length ?? 0) >= 100);
}

/** Team material stays inside the authenticated reader's scope. Never merge local notes, guesses or private corrections. */
export async function teamFacts(board: CollaborativeTeamBoard, scope: TeamDecisionScope, canStart: boolean): Promise<KnowledgeFacts> {
  const { items, read, finish } = collection(true);
  if (!window.studio.teamDecisions) return { items: [], partial: true };
  const [decisions, rules] = await Promise.all([read(() => window.studio.teamDecisions(scope)),
    canStart && board.supportsAgentContext ? read(() => window.studio.teamAgentRules({
      workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId,
    })) : undefined]);
  const topics = decisions?.topics?.questions ?? [];
  for (const group of ['current', 'replaced'] as const) for (const item of decisions?.[group] ?? []) {
    const cards = item.cards.flatMap(line => {
      const match = board.truncated ? board.cards.find(card => card.id === line.id) : findCard(line, board.cards);
      return match ? [{ id: match.id, title: match.title }] : [];
    });
    const question = topics.find(q => q.decision === item.id);
    items.push({ id: 'team:' + item.id, kind: 'decision', state: group, title: item.what, source: 'discussion', by: item.by, date: item.at,
      reason: item.why, detail: question?.question ?? item.said?.words, successor: item.replaced?.now?.what, cards, topic: question?.topic });
  }
  for (const question of topics) if (!question.decision) items.push({
    id: 'topic:' + question.id, kind: 'question', state: 'open', title: question.question, detail: question.options.join('\n'),
    source: 'discussion', cards: [], topic: question.topic, date: '',
  });
  for (const [index, rule] of rules?.rules.entries() ?? []) items.push({
    id: 'team-rule:' + rules!.revision + ':' + index, kind: 'rule', state: rule.enabled ? 'current' : 'disabled', title: rule.body,
    source: 'agentRules', date: '', revision: rules!.revision, cards: [], projectWide: true,
  });
  return finish();
}
