export type TeamTrelloItem = { sourceId:string; title:string; description:string; listName:string|null };
export type TeamTrelloChange =
  | { action:'check'; sourceIds:string[] }
  | { action:'collect'; confirmed:true; items:TeamTrelloItem[] };
export type TeamTrelloResult = { known:string[]; created:number; skipped:number };
export type TeamTrelloScope = { projectId:string; workspaceId:string; expectedMemberId:string };
export type TeamTrelloInput = TeamTrelloScope & (
  | { boardId:string; json?:never }
  | { json:string; boardId?:never }
);
export type TeamTrelloAccept = TeamTrelloInput & { confirmed:true; fingerprint:string; sourceIds:string[] };
