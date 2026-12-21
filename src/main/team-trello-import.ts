import { createHash } from 'node:crypto';
import type { TeamTrelloInput, TeamTrelloAccept, TeamTrelloItem } from '../shared/team-trello';
import type { TrelloImportPreview } from '../shared/types';
import type { TeamRemoteClient } from './team-remote-client';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { parseTrelloBoard } from './trello-import';

type Remote = Pick<TeamRemoteClient, 'teamTrelloIdeas'>;
function inspect({workspaceId,projectId,expectedMemberId,json}: TeamTrelloInput) {
  const scope = {workspaceId,projectId,expectedMemberId};
  const board = parseTrelloBoard(json);
  const fingerprint = createHash('sha256').update(JSON.stringify([scope,board.fingerprint])).digest('hex');
  const cards = board.cards.map(card=>{
    const {sourceId,title,description}=card;
    const listName=card.listName?.trim() || null;
    const restricted = [title,description,listName ?? ''].some(suspiciousTeamPlanText);
    const malformed = /[\r\n\t]/.test(title+(listName??'')) ||
      [title,description,listName??''].some(text=>/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(text));
    const reason = restricted ? 'Sensitive content' : malformed ? 'Invalid text' : card.reason ??
      (title.length > 160 || description.length > 8000 || (listName?.length ?? 0) > 160 ? 'Text exceeds team limits' : null);
    // Keep private exports out of IPC results as well as requests to the team server.
    return {sourceId,title:restricted?'…':title,description:restricted?'':description,listName:restricted?null:listName,
      archived:card.archived,eligible:!reason,reason,labels:[],labelNote:null,listId:null,
      importedIdeaId:null,importedCardId:null};
  });
  return {scope,fingerprint,cards,boardName:board.boardName};
}

/** A local file preview only looks up stable source IDs. No board export crosses the network. */
export async function previewTeamTrelloIdeas(remote:Remote,input:TeamTrelloInput):Promise<TrelloImportPreview> {
  const {scope,fingerprint,cards,boardName}=inspect(input);
  const ids = cards.map(c=>c.sourceId);
  const known = ids.length ? new Set((await remote.teamTrelloIdeas(scope,{action:'check',sourceIds:ids})).known) : new Set<string>();
  return {fingerprint,boardName,total:cards.length,duplicates:known.size,
    eligible:cards.filter(c=>c.eligible && !known.has(c.sourceId)).length,
    cards:cards.map(c=>({...c,importedIdeaId:known.has(c.sourceId)?c.sourceId:null}))};
}

export async function acceptTeamTrelloIdeas(remote:Remote,input:TeamTrelloAccept) {
  const {scope,fingerprint,cards}=inspect(input);
  const selection=input.sourceIds;
  if (input.confirmed!==true || fingerprint!==input.fingerprint || !Array.isArray(selection) || !selection.length ||
      selection.length>cards.length || new Set(selection).size!==selection.length) throw Error('Review the Trello selection again.');
  const sources=new Map(cards.map(c=>[c.sourceId,c]));
  const items:TeamTrelloItem[]=Array.from(selection,sourceId=>{
    const card=sources.get(sourceId);
    if (!card?.eligible) throw Error('Review the Trello selection again.');
    return {sourceId,title:card.title,description:card.description,listName:card.listName};
  });
  const {created,skipped}=await remote.teamTrelloIdeas(scope,{action:'collect',items,confirmed:true});
  return {created,skipped};
}
