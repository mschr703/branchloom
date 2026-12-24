import { createHash } from 'node:crypto';
import { IDEA_NOTES_LIMIT } from '../shared/ideas';
import type { TeamTrelloInput, TeamTrelloAccept, TeamTrelloItem } from '../shared/team-trello';
import type { TrelloImportPreview } from '../shared/types';
import type { TeamRemoteClient } from './team-remote-client';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { parseTrelloBoard } from './trello-import';
import type { TrelloConnection } from './trello-connection';

/** Team servers released before this limit reject the whole selection without naming a card. */
const earlierLimit = 8000;
export const OLD_TEAM_SERVER_TEXT = 'The team server rejected the selection with long descriptions.';

type Remote = Pick<TeamRemoteClient, 'teamTrelloIdeas'>;
type Reader = Pick<TrelloConnection, 'boardJson'>;

// Use the local read-only connection. The renderer and coordinator never
// receive credentials or the raw response from the connected board.
async function inspect(input: TeamTrelloInput, trello?: Reader) {
  const {workspaceId,projectId,expectedMemberId,boardId}=input;
  const scope = {workspaceId,projectId,expectedMemberId};
  let json: string;
  if ('boardId' in input) {
    if ('json' in input || !trello || typeof boardId !== 'string' || !/^[a-f0-9]{24}$/i.test(boardId))
      throw Error('Choose a single Trello source.');
    json = await trello.boardJson(boardId);
  } else {
    json = input.json;
  }
  const board = parseTrelloBoard(json);
  const fingerprint = createHash('sha256').update(JSON.stringify([scope,boardId ?? null,board.fingerprint])).digest('hex');
  const cards = board.cards.map(card=>{
    const {sourceId,title,description}=card;
    const listName=card.listName?.trim() || null;
    const restricted = [title,description,listName ?? ''].some(suspiciousTeamPlanText);
    const malformed = /[\r\n\t]/.test(title+(listName??'')) ||
      [title,description,listName??''].some(text=>/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(text));
    const reason = restricted ? 'Sensitive content' : malformed ? 'Invalid text' : card.reason ??
      (title.length > 160 || description.length > IDEA_NOTES_LIMIT || (listName?.length ?? 0) > 160 ? 'Text exceeds team limits' : null);
    // The person has to find the card in Trello. Only what looks like a secret itself stays out of the result.
    const shown = (text: string) => suspiciousTeamPlanText(text) ? '…' : text;
    return {sourceId,title:shown(title),description:restricted?'':description,listName:listName && shown(listName),
      archived:card.archived,eligible:!reason,reason,labels:[],labelNote:null,listId:null,
      importedIdeaId:null,importedCardId:null};
  });
  return {scope,fingerprint,cards,boardName:board.boardName};
}

/** Only source IDs go to the coordinator during preview. */
export async function previewTeamTrelloIdeas(remote:Remote,input:TeamTrelloInput,trello?: Reader):Promise<TrelloImportPreview> {
  const {scope,fingerprint,cards,boardName}=await inspect(input,trello);
  const ids = cards.map(c=>c.sourceId);
  const known = ids.length ? new Set((await remote.teamTrelloIdeas(scope,{action:'check',sourceIds:ids})).known) : new Set<string>();
  return {fingerprint,boardName,total:cards.length,duplicates:known.size,
    eligible:cards.filter(c=>c.eligible && !known.has(c.sourceId)).length,
    cards:cards.map(c=>({...c,importedIdeaId:known.has(c.sourceId)?c.sourceId:null}))};
}

export async function acceptTeamTrelloIdeas(remote:Remote,input:TeamTrelloAccept,trello?: Reader) {
  const selection=input.sourceIds;
  if (input.confirmed!==true || !Array.isArray(selection) || !selection.length || selection.length>5000 ||
      new Set(selection).size!==selection.length) throw Error('Review the Trello selection again.');
  // Re-read Trello at confirmation so changed descriptions cannot be silently shared.
  const {scope,fingerprint,cards}=await inspect(input,trello);
  if (fingerprint!==input.fingerprint || selection.length>cards.length) throw Error('Review the Trello selection again.');
  const sources=new Map(cards.map(c=>[c.sourceId,c]));
  const items:TeamTrelloItem[]=Array.from(selection,sourceId=>{
    const card=sources.get(sourceId);
    if (!card?.eligible) throw Error('Review the Trello selection again.');
    return {sourceId,title:card.title,description:card.description,listName:card.listName};
  });
  try {
    const {created,skipped}=await remote.teamTrelloIdeas(scope,{action:'collect',items,confirmed:true});
    return {created,skipped};
  } catch (reason) {
    const refused=reason instanceof Error && reason.message.includes('HTTP 400');
    throw refused && items.some(item=>item.description.length>earlierLimit) ? Error(OLD_TEAM_SERVER_TEXT) : reason;
  }
}
