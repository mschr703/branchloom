/** What a new card folder gets in addition to the files Git brings. Paths start at the repository, with "/". */
export interface FolderExtras { copies: string[]; links: string[] }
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
}
export interface SaveFolderExtras { projectId: string; repositoryId: string; extras: FolderExtras }
