import type { IdeaPart, IdeaSplitRole } from './idea-split';

export type TeamTrelloItem = { sourceId:string; title:string; description:string; listName:string|null };
export type TeamTrelloChange =
  | { action:'check'; sourceIds:string[] }
  | { action:'collect'; confirmed:true; items:TeamTrelloItem[] };
export type TeamTrelloResult = { known:string[]; created:number; skipped:number };
/** One collected Trello card, as the shared Ideenraum shows it. */
export type TeamIdeaRow = {
  id:string; title:string; list:string|null; collectedAt:string;
  /** Already moved to the board. Without cardId that card is archived or gone. */
  taken:boolean; cardId?:string;
  /** Start of the description. Missing without a text or without the right to read it. */
  excerpt?:string; more?:true;
  /** The text looks like access data and stays on the team server. */
  hidden?:true;
  /** A mixed idea and its two parts. The original is taken, because its text lives on in the parts. */
  split?:IdeaSplitRole;
  /** What this person decided while planning. It comes from this device and never travels to the team server. */
  review?:{ kind?:import('./project-planning').PlanningKind; area?:string; priority?:import('./types').CardPriority };
};
/** texts tells whether this reader may open descriptions at all, arrange whether they may change the order for everyone,
 * and divide whether they may split a mixed idea. */
export type TeamIdeaList = { projectId:string; texts:boolean; arrange?:true; divide?:true; ideas:TeamIdeaRow[] };
export type TeamIdeaOrder = { action:'order'; ideaId:string; targetId:string; after:boolean };
export type TeamIdeaSplit = { action:'split'; ideaId:string; task:IdeaPart; rule:IdeaPart; confirmed:true };
export type TeamIdeaSplitUndo = { action:'undo-split'; ideaId:string; confirmed:true };
export type TeamIdeaText = { id:string; description:string };
export type TeamTrelloScope = { projectId:string; workspaceId:string; expectedMemberId:string };
export type TeamTrelloInput = TeamTrelloScope & (
  | { boardId:string; json?:never }
  | { json:string; boardId?:never }
);
export type TeamTrelloAccept = TeamTrelloInput & { confirmed:true; fingerprint:string; sourceIds:string[] };
export type TeamTransferRequest = TeamTrelloScope & ({ action:'read' } | { action:'undo'; stamp:string; confirmed:true });
