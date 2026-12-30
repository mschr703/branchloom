import type { SessionState } from './types';

/** What a run leaves for whoever continues: what is new, what to use, what was checked, what is open. */
export const handoffFields = ['new', 'use', 'checked', 'open'] as const;
export type HandoffField = typeof handoffFields[number];
export type HandoffNotes = Record<HandoffField, string>;

/** All four notes together. */
export const HANDOFF_LIMIT = 1_600;
export const handoffLength = (notes: HandoffNotes) => handoffFields.reduce((sum, field) => sum + notes[field].length, 0);

export const handoffHeading = /^[\s#*_-]*handoff[\s*_:]*$/i;
export const handoffLabel = /^[\s*_-]*(new|use|checked|open)[\s*_]*:[\s*_]*(.*)$/i;

/** Split a labeled handoff from already filtered text. No heading means a regular answer. */
export function splitHandoff(text: string): { notes: HandoffNotes; rest: string } | undefined {
  const notes: HandoffNotes = { new: '', use: '', checked: '', open: '' };
  const lines = text.split(/\r\n?|\n/);
  const at = lines.map((line) => handoffHeading.test(line)).lastIndexOf(true);
  if (at < 0) return;
  let field: keyof HandoffNotes = 'new';
  for (const line of lines.slice(at + 1)) {
    const found = handoffLabel.exec(line);
    if (found) field = found[1]!.toLowerCase() as keyof HandoffNotes;
    notes[field] = `${notes[field]}\n${(found ? found[2]! : line).trim()}`.trim();
  }
  return { notes, rest: lines.slice(0, at).join('\n').trim() };
}

/** Facts from Git at the end of the run. The agent never supplies them. */
export interface HandoffGit {
  head: string;
  /** Commits were added while the run lasted. */
  committed: boolean;
  /** Changes without a commit were left in the folder. */
  dirty: boolean;
  /** The folder already held changes when the run began. */
  preexisting: boolean;
  /** At most the first eight paths. */
  files: string[];
  fileCount: number;
  lines: { added: number; removed: number } | null;
}

export interface RunHandoff {
  sessionId: string;
  projectId: string;
  cardId: string;
  agentName: string;
  startedAt: string;
  endedAt: string | null;
  state: SessionState;
  /** The program ended on its own and without an error. */
  finished: boolean;
  /** Null when the agent left none. */
  notes: HandoffNotes | null;
  /** The notes are the whole last message of the agent. Nobody wrote it for others to read. */
  bare?: true;
  editedAt: string | null;
  /** A member's agent worked on this team card, in a worktree of another device. */
  elsewhere?: true;
  /** The owner made it on their own device, before the project moved to the team server that names it now. */
  moved?: true;
  git: HandoffGit | null;
}

export interface EditRunHandoff { projectId: string; sessionId: string; notes: HandoffNotes }
