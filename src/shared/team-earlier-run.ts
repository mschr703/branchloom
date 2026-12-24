import { HANDOFF_LIMIT, handoffFields, handoffLength, type HandoffGit, type HandoffNotes } from './run-handoff';

/** What a device adds to the last report of its run. The notes are the agent's words, the rest is what Git says. */
export interface TeamRunNotes {
  notes: HandoffNotes | null;
  git: Pick<HandoffGit, 'head' | 'committed' | 'dirty'> | null;
}

/** What the last run of a team card left. Only for people who may start agents in the project, like the description. */
export interface TeamEarlierRun {
  runId: string;
  /** It ran on the device with the project, not on one of a member. */
  onHost?: true;
  /** The owner made it before the project moved to a hosted team server. */
  moved?: true;
  startedAt: string;
  endedAt: string;
  /** The program ended on its own and without an error. */
  finished: boolean;
  notes: HandoffNotes | null;
  /** The words are no longer only the agent's. */
  edited: boolean;
  git: Pick<HandoffGit, 'head' | 'committed' | 'dirty' | 'files' | 'fileCount'> | null;
}

const invalid = (): never => { throw Error('Team run handoff is invalid.'); };
const time = (value: unknown) => typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value)) ? value : invalid();

function checkedNotes(value: unknown): HandoffNotes | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return invalid();
  const notes = Object.fromEntries(handoffFields.map((field) => {
    const text = (value as Partial<HandoffNotes>)[field];
    return [field, typeof text === 'string' && !text.includes('\0') ? text : invalid()];
  })) as HandoffNotes;
  return handoffLength(notes) > HANDOFF_LIMIT ? invalid() : notes;
}

function checkedGit(value: unknown): TeamRunNotes['git'] {
  if (value === null) return null;
  const { head, committed, dirty } = (value ?? {}) as Partial<HandoffGit>;
  if (typeof head !== 'string' || !/^[0-9a-f]{40,64}$/i.test(head) || typeof committed !== 'boolean' || typeof dirty !== 'boolean') return invalid();
  return { head, committed, dirty };
}

export function checkedRunNotes(value: unknown): TeamRunNotes {
  const { notes = null, git = null } = (value && typeof value === 'object' ? value : invalid()) as Partial<TeamRunNotes>;
  return { notes: checkedNotes(notes), git: checkedGit(git) };
}

/** The same with the names of the files, as the team server hands it out. */
export function checkedRunGit(value: unknown): TeamEarlierRun['git'] {
  const git = checkedGit(value);
  if (!git) return null;
  const { files = [], fileCount = 0 } = value as Partial<HandoffGit>;
  if (!Array.isArray(files) || files.length > 8 || files.some((file) => typeof file !== 'string' || !file || file.length > 300)
    || !Number.isSafeInteger(fileCount) || fileCount < files.length || fileCount > 100) return invalid();
  return { ...git, files: [...files], fileCount };
}

/** Read only known fields. A newer team server may say more. */
export function checkedEarlierRun(value: unknown): TeamEarlierRun {
  const { runId, onHost, moved, startedAt, endedAt, finished, edited, notes, git } = (value && typeof value === 'object' ? value : invalid()) as Partial<TeamEarlierRun>;
  if (typeof runId !== 'string' || !/^[0-9a-f-]{36}$/i.test(runId) || typeof finished !== 'boolean' || typeof edited !== 'boolean') return invalid();
  return { runId, ...(onHost === true && { onHost }), ...(moved === true && { moved }), startedAt: time(startedAt), endedAt: time(endedAt), finished, edited, notes: checkedRunNotes({ notes }).notes, git: checkedRunGit(git ?? null) };
}
