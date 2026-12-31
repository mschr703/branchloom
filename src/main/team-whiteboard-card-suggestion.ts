import type { CardPlacesReply, TeamCardPlacesInput } from '../shared/whiteboard-card-places';
import type { StudioStore } from './store';
import { patiently } from './team-patience';
import type { TeamRemoteClient } from './team-remote-client';
import { askAgent, workflowProfile } from './team-whiteboard-ai';
import { requireWhiteboardManager, type WhiteboardManagerSource } from './team-whiteboard-manager';
import { askForPlaces, checkedPlacesInput, placesSchema, stillFitting } from './whiteboard-card-suggestion';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'whiteboard' | 'board'>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The Whiteboard as this member may change it right now. Areas stay out, because nobody can put anything into them in a team. */
async function current(remote: Remote, { workspaceId, projectId, expectedMemberId }: TeamCardPlacesInput) {
  const { member, projects } = await remote.workspace(workspaceId);
  if (member.id !== expectedMemberId || member.revokedAt || member.workspaceId !== workspaceId) throw new Error('Das Teamkonto oder der Projektzugriff hat sich geändert.');
  const project = projects.find(item => item.id === projectId);
  if (!project || project.archived || !project.canEditDraft) throw new Error('Current team project access does not permit this action.');
  const whole = await remote.whiteboard({ workspaceId, projectId, expectedMemberId, levels: true });
  return { board: { ...whole, sections: whole.sections?.filter(section => section.layout === 'column') }, waiting: whole.cardInbox?.waiting ?? [] };
}

/** Asks an agent on the device of this member where waiting cards belong. The team sees nothing of it before the member saves a suggestion. */
export async function suggestTeamCardPlaces(remote: Remote, input: TeamCardPlacesInput, deps: { store: StudioStore; whiteboardProfiles?: WhiteboardManagerSource }): Promise<CardPlacesReply> {
  const { workspaceId, projectId, expectedMemberId, cardIds, wish, managerKey, recipientKey } = input ?? {};
  if (![workspaceId, projectId, expectedMemberId].every(id => typeof id === 'string' && UUID.test(id))) throw new Error('Invalid team project.');
  checkedPlacesInput({ cardIds, wish });
  const { board, waiting } = await current(remote, input);
  const manager = () => requireWhiteboardManager(deps.whiteboardProfiles, { workspaceId, projectId, memberId: expectedMemberId }, managerKey!);
  const profile = managerKey === undefined ? workflowProfile(deps.store, recipientKey) : await manager();
  const { columns, cards } = await remote.board({ workspaceId, projectId, expectedMemberId, cards: 'all' });
  const names = new Map(columns.map(column => [column.id, column.name])), titles = new Map(cards.map(card => [card.id, card.title]));
  const waits = new Set(waiting), open = new Map(cards.filter(card => waits.has(card.id)).map(card => [card.id, card]));
  const reply = await askForPlaces({ board, titles, wish, waiting: [...new Set(cardIds)].flatMap(id => {
    const card = open.get(id);
    return card ? [{ id, title: card.title, column: names.get(card.columnId) ?? '', labels: card.labels ?? [], area: card.planningArea ?? undefined }] : [];
  }) }, prompt => askAgent(profile, prompt, placesSchema));
  // The suggestion is ready. A silent team server says nothing against it.
  const now = await patiently(() => current(remote, input));
  if (managerKey !== undefined) await patiently(manager);
  return stillFitting(reply, now.waiting, now.board);
}
