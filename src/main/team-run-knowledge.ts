import { createHash } from 'node:crypto';
import { CARD_MEMORY_MAX_CHARACTERS } from '../shared/card-memory';
import type { ReferenceChoice } from '../shared/card-reference';
import { checkedRunChoice, RUN_KNOWLEDGE_OFFERS, RUN_KNOWLEDGE_STALE, runKnowledgeText, type RunKnowledge, type RunKnowledgeItem,
  type RunKnowledgeReason, type RunKnowledgeRequest } from '../shared/run-knowledge';
import { TEAM_ORDER_CHANGED } from '../shared/team-run-order';
import { knowledgeMatches, knowledgePassage, type ReleasedReference } from './card-knowledge';
import { isCardReference } from './card-reference-lock';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { READ_DESCRIPTION } from './team-card-brief';
import { withheldKnowledge } from './team-card-knowledge';
import type { TeamRemoteClient } from './team-remote-client';
import { requireTeamProjectCapability } from './team-workspace';

/** The team server suggests released references for one open task. Only people who may read card texts get an answer. */
export function findRunKnowledge(store: StudioStore, credential: string, { projectId, cardId, query, keep }: RunKnowledgeRequest): RunKnowledge {
  return store.db.transaction((): RunKnowledge => {
    requireTeamProjectCapability(store.db, credential, projectId, READ_DESCRIPTION);
    if (!store.db.prepare('SELECT 1 FROM cards WHERE id=? AND project_id=? AND archived_at IS NULL').get(cardId, projectId) ||
        isCardReference(store.db, cardId)) throw Error(TEAM_ORDER_CHANGED);
    const { items, matches, limited } = knowledgeMatches(store, store.card(cardId), '', query);
    const chosen = keep.flatMap(id => items.filter(item => item.id === id));
    const offers: { item: ReleasedReference; reason: RunKnowledgeReason }[] = [...chosen.map(item => ({ item, reason: 'chosen' as const })),
      ...matches.filter(({ item }) => !keep.includes(item.id))];
    const open = offers.filter(({ item }) => !withheldKnowledge(item));
    // The count covers the whole project. Counting per search would tell which words a withheld text contains.
    return { projectId, cardId, total: items.length, blocked: items.filter(withheldKnowledge).length,
      limited: limited || open.length > chosen.length + RUN_KNOWLEDGE_OFFERS,
      items: open.slice(0, chosen.length + RUN_KNOWLEDGE_OFFERS).map(({ item, reason }): RunKnowledgeItem => ({ id: item.id,
        stamp: createHash('sha256').update(JSON.stringify([projectId, item.id, item.stamp])).digest('hex'),
        title: safeArchiveTitle(item.title), ...knowledgePassage(item), releasedAt: item.released, reason })) };
  })();
}

/** Read the chosen texts again right before the start. The window names them, but never supplies a text. */
export async function chosenRunKnowledge(remote: Pick<TeamRemoteClient, 'runKnowledge'>, scope: { workspaceId: string; projectId: string; expectedMemberId: string }, cardId: string,
  choice: ReferenceChoice[]): Promise<string> {
  const wanted = checkedRunChoice(choice);
  if (!wanted.length) return '';
  const { items = [] } = await remote.runKnowledge(scope, { projectId: scope.projectId, action: 'find', cardId, query: '',
    keep: wanted.map(item => item.id) }) ?? {};
  const text = runKnowledgeText(wanted.map(({ id, stamp }) => {
    const item = items.find(entry => entry.id === id && entry.stamp === stamp);
    if (!item) throw Error(RUN_KNOWLEDGE_STALE);
    return item;
  }));
  if (text.length > CARD_MEMORY_MAX_CHARACTERS) throw Error('Memory-Auswahl zu lang. Bitte weniger Quellen auswählen.');
  assertSafeModelContext([{ field: 'Projektwissen', text }]);
  return text;
}
