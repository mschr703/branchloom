import { checkedTeamHandoffPreview, type TeamHandoffEntry, type TeamHandoffPreview } from '../shared/team-handoff-preview';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { StudioStore } from './store';
import { launchHandoffReferences } from './team-agent-bridge';
import { coordinationForCard } from './team-coordination';
import { teamRunGate } from './team-run-gate';
import { deriveRunHandoff } from './team-run-handoff';
import { requireTeamProjectCapability } from './team-workspace';

/** A project reader can see which already shared notes would be selected now. This does not
 * claim a run, access the agent bridge, mark an answer as fetched or authorize a later start. */
export function teamHandoffPreview(store: StudioStore, credential: string, projectId: string, cardId: string,
  hosted = true): TeamHandoffPreview {
  if (!validManagerId(projectId) || !validManagerId(cardId)) throw Error('Invalid team coordination request.');
  return store.db.transaction(() => {
    requireTeamProjectCapability(store.db, credential, projectId, 'read');
    if (!store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL')
      .get(cardId, projectId)) throw Error('Team coordination is not permitted.');
    const gate = teamRunGate(store, projectId, cardId, hosted);
    const group = coordinationForCard(store, cardId);
    const peers = new Set(group?.cards.map(c => c.id));
    const reply = (state: TeamHandoffPreview['state'], entries: TeamHandoffEntry[]) =>
      checkedTeamHandoffPreview({ projectId, cardId, state, entries, groupId: group?.id ?? null,
        groupRevision: group?.revision ?? null, messageCount: group?.messages.length ?? 0,
        lastMessageId: group?.messages.at(-1)?.id ?? null }, projectId, cardId);
    if (!gate.dependencies.length) return reply('idle', []);
    if (!group) return reply('unbound', gate.dependencies.map(dep =>
      ({ cardId: dep.prerequisiteCardId, status: 'outside' })));
    // A blocked sibling also prevents the selected card from launching. Never label speculative
    // input as current. Exact prerequisite reasons remain available on the card's existing gate.
    const unavailable = (state: 'blocked' | 'stale') => reply(state, gate.dependencies.map(dep => ({
      cardId: dep.prerequisiteCardId,
      status: peers.has(dep.prerequisiteCardId) || dep.status === 'blocked' ? 'blocked' : 'outside',
    })));
    if (group.stale) return unavailable('stale');
    if (!gate.canStart) return unavailable('blocked');

    const { handoff } = deriveRunHandoff(store, gate, group);
    let selected: ReturnType<typeof launchHandoffReferences> = [];
    if (handoff?.predecessors.length) {
      try { selected = launchHandoffReferences(group, cardId, handoff); }
      catch { return unavailable('stale'); }
    }
    const entries = gate.dependencies.map((dep): TeamHandoffEntry => {
      const cardId = dep.prerequisiteCardId;
      if (!peers.has(cardId)) return { cardId, status: 'outside' };
      const source = selected.find(item => item.cardId === cardId);
      if (!source) return { cardId, status: group.messages.some(m => m.kind === 'note' && m.cardId === cardId)
        ? 'older' : 'missing' };
      const message = group.messages.find(m => m.id === source.messageId)!;
      return { ...source, status: 'current', runId: dep.runId, createdAt: message.createdAt };
    });
    return reply('ready', entries);
  })();
}
