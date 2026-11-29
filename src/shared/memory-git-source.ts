export interface MemoryGitCommit {
  hash: string;
  subject: string;
  committedAt: string;
}

export type MemoryGitSourceState = 'in-history' | 'outside-history' | 'missing' | 'repository-changed' | 'unavailable';
export type MemoryGitFileReview = 'unchanged' | 'changed' | 'missing-files' | 'unavailable';

export interface MemoryGitSource extends MemoryGitCommit {
  noteId: string;
  attachedAt: string;
  state: MemoryGitSourceState;
  /** Compares only files touched by the cited commit with committed HEAD, never note meaning or uncommitted work. */
  fileReview: MemoryGitFileReview;
}
