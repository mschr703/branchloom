/** What a new card folder gets in addition to the files Git brings. Paths start at the repository, with "/". */
export interface FolderExtras { copies: string[]; links: string[] }
export interface CheckoutSize { bytes: number; fullBytes: number; files: number }
export interface CheckoutEstimate extends CheckoutSize {
  selected: string[];
  freeBytes: number;
  freeMemory: number;
  needed: number;
  copies: Array<{ cardId: string; title: string; bytes: number }>;
}
export type ExtraProblem = 'missing' | 'path' | 'not-ignored' | 'symlink' | 'repository' | 'unreadable' | 'too-many' | 'too-large' | 'file' | 'folder-rule';

export const MAX_COPY_FILES = 200;
export const MAX_COPY_BYTES = 20 * 1024 * 1024;

export interface ExtraCandidate { path: string; folder: boolean; sensitive: boolean }
export interface ExtraPreview {
  path: string;
  folder: boolean;
  /** Relative to the chosen folder. The first ones, up to the copy limit. */
  files: string[];
  fileCount: number;
  bytes: number;
  /** Counting stops at the copy limit. */
  more: boolean;
  /** Files whose name suggests keys or sign-in data. */
  sensitive: string[];
  copyProblem: ExtraProblem | null;
  linkProblem: ExtraProblem | null;
}
export interface ChosenExtra extends ExtraPreview { kind: 'copy' | 'link'; problem: ExtraProblem | null }
export interface FolderExtrasView {
  projectId: string;
  repositoryId: string;
  repositoryPath: string;
  candidates: ExtraCandidate[];
  moreCandidates: boolean;
  chosen: ChosenExtra[];
  checkout?: CheckoutEstimate;
}
export interface SaveFolderExtras { projectId: string; repositoryId: string; extras: FolderExtras; selected?: string[] }

const sensitiveName = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.ssh|\.aws|id_(?:rsa|ed25519|ecdsa)|[^/]*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|secret)|credentials?(?:\.[^/]*)?|secrets?(?:\.[^/]*)?)(?:\/|$)/i;
/** Judged by its name alone. Nobody reads such a file for that. */
export const mayHoldSecrets = (path: string): boolean => sensitiveName.test(path);
