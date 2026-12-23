/** `prepare` runs once in a new card folder before the first run, `stop` right before the folder is removed. */
export type ScriptKind = 'prepare' | 'stop';
/** The command that runs right now for a card. */
export interface RunningCardScript { kind: ScriptKind; step: string }
/** A file of the repository that belongs to the approved version. Of a package.json only its scripts count. */
export interface ScriptFile { path: string; part: 'file' | 'scripts'; content: string }

export interface ApprovedScript { text: string; approvedAt: string }
/** A card whose folder holds another version of a named file than the approved one. */
export interface WaitingCard { cardId: string; title: string; kind: ScriptKind; files: string[] }
export interface CardScriptsView {
  projectId: string;
  /** Changes when the folder of the project points to a different repository. */
  repositoryId: string;
  prepare: ApprovedScript | null;
  stop: ApprovedScript | null;
  waiting: WaitingCard[];
}

export interface ReviewCardScript { projectId: string; repositoryId: string; kind: ScriptKind; text: string; /** Looks into the folder of this card instead of the state a new folder starts from. */ cardId?: string }
export interface ScriptReview {
  kind: ScriptKind;
  /** One command per line, in this order. */
  steps: string[];
  files: ScriptFile[];
  /** Names exactly this version. */
  token: string;
}
export interface ApproveCardScript extends ReviewCardScript { token: string; confirmed: true }
