import { randomUUID } from 'node:crypto';
import type { CardKnowledge, KnowledgeRequest } from '../shared/card-knowledge';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_DENIED } from '../shared/team-run-order';
import { changeCardKnowledge, type KnowledgeRules } from './card-knowledge';
import { unsafe } from './memory-passage';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { READ_DESCRIPTION, withheldCardDescription } from './team-card-brief';
import { mayOpenDescriptions } from './team-manager-descriptions';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { requireTeamProjectCapability } from './team-workspace';

/** A team never shows such a text, even if one device released it before the project was shared. */
export const withheldKnowledge = ({ title, description }: { title: string; description: string }) =>
  unsafe([title, description]) || suspiciousTeamPlanText(title) || withheldCardDescription(description);
const rules: KnowledgeRules = { changed: TEAM_ORDER_CHANGED, blocked: withheldKnowledge };

/** Everyone who can read the project sees which references are released. The text stays with those who may open descriptions,
 * and only an owner or admin among them can confirm it. */
export function teamCardKnowledge(store: StudioStore, credential: string, request: KnowledgeRequest): CardKnowledge {
  const { db } = store, { projectId, action } = request;
  const deciding = action !== 'knowledge';
  const run = db.transaction((): CardKnowledge => {
    const actor = requireTeamProjectCapability(db, credential, projectId, deciding ? 'manage_task' : 'read');
    if (deciding) {
      if (actor.role !== 'owner' && actor.role !== 'admin') throw Error(TEAM_ORDER_DENIED);
      requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
      requireTeamProjectCapability(db, credential, projectId, READ_DESCRIPTION);
    }
    const result = changeCardKnowledge(store, request, rules);
    if (deciding) {
      const log = db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
        command, payload_json, base_revision, committed_revision, created_at)
        SELECT ?, ?, ?, project_id, id, 'card_knowledge', ?, content_revision, content_revision, ? FROM cards WHERE id=?`);
      const now = new Date().toISOString();
      for (const card of request.cards) log.run(actor.workspaceId, randomUUID(), actor.id, JSON.stringify({ action }), now, card.id);
    }
    const readable = mayOpenDescriptions(db, actor.id, projectId);
    return { projectId, cards: result.cards.map(card => ({ ...card, title: safeArchiveTitle(card.title),
      ...(!readable && { text: null, truncated: false }) })) };
  });
  return deciding ? run.immediate() : run();
}
