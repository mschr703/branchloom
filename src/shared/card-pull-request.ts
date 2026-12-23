/** What stands in the way, most important first. Only `ready` means that nothing does. */
export type PullRequestHeadline = 'merged' | 'closed' | 'conflict' | 'checksFailed' | 'changesRequested' | 'draft' | 'reviewMissing' | 'checksRunning' | 'checking' | 'behind' | 'blocked' | 'ready';
/** How the card folder compares to the pull request. `unknown`: the commit on GitHub was not fetched yet. */
export type LocalState = 'same' | 'ahead' | 'behind' | 'different' | 'unknown';

export interface PullRequestStatus {
  number: number;
  title: string;
  author: string;
  branch: string;
  base: string;
  /** Set when the work comes from another repository. */
  fork: string | null;
  headline: PullRequestHeadline;
  /** People whose latest word is an approval and who belong to the repository. */
  approvals: string[];
  changesRequested: string[];
  /** Null when GitHub does not show this account how many approvals are required. */
  required: number | null;
  /** A required approval has to be about the latest commit, and none is. */
  latestMissing: boolean;
  /** Names of checks. `failed` and `running` are the required ones, or all of them if none is required. */
  checks: { passed: number; running: string[]; failed: string[]; optionalFailed: string[] };
  /** Only on request and only if nothing but the review is missing. It never changes the headline. */
  exception: 'possible' | 'no' | 'unknown' | null;
  /** The GitHub account that the exception is about. */
  account: string | null;
  local: LocalState | null;
  /** The card folder holds changes that are in no commit. */
  unsaved: boolean;
  readAt: string;
}

export interface CardPullRequest {
  cardId: string;
  /** Null when the project folder has no unambiguous repository on GitHub. */
  repository: string | null;
  /** The card's own branch. */
  branch: string | null;
  /** Chosen by hand for this card on this device. */
  linked: number | null;
  refresh: boolean;
}
/** Null when no pull request belongs to the card. */
export interface CardPullRequestReading { card: CardPullRequest; status: PullRequestStatus | null }
export interface LinkCardPullRequest { cardId: string; /** A number or an address on GitHub. Null goes back to the card's branch. */ pull: string | null }

/** The repository is the one that the shown state came from. */
export interface OpenCardPullRequest { cardId: string; repository: string; number: number }
