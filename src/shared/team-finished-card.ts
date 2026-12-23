import type { HandoffNotes } from './run-handoff';
import { checkedRunNotes, checkedRunGit, type TeamEarlierRun } from './team-earlier-run';
import { validManagerId } from './team-manager-check-validation';

/** A finished card a team card builds on. Only for people who may start agents in the project, like the description. */
export interface TeamFinishedCard {
  cardId: string;
  title: string;
  /** The last run came to its end, a person confirmed it after stopping it, or there is only their own word. */
  done: 'run' | 'confirmed' | 'user';
  /** Empty without a run. */
  at: string;
  /** The task is a different one since that run. */
  changed: boolean;
  /** A person corrected the report. */
  corrected: boolean;
  /** It ran on the device that holds the project. What it left stays there. */
  withheld: boolean;
  notes: HandoffNotes | null;
  git: TeamEarlierRun['git'];
  /** Whether its code is in the commit the next run starts from, and in which commit. Null if it left no code. */
  code: { commit: string | null; reason: 'apart' | 'unknown' | null } | null;
}

/** As many as one card can wait for. */
const MOST = 8;
const invalid = (): never => { throw Error('Team card results are invalid.'); };

/** Read only known fields. A newer team server may say more. */
export function checkedFinishedCards(value: unknown): TeamFinishedCard[] {
  if (!Array.isArray(value) || value.length > MOST) return invalid();
  return value.map((item) => {
    const { cardId, title, done, at, changed, corrected, withheld, notes, git, code } = (item && typeof item === 'object' ? item : invalid()) as Partial<TeamFinishedCard>;
    if (!validManagerId(cardId) || typeof title !== 'string' || !title.trim() || title.length > 200 || done !== 'run' && done !== 'confirmed' && done !== 'user'
      || typeof at !== 'string' || at.length > 40 || at !== '' && Number.isNaN(Date.parse(at))
      || typeof changed !== 'boolean' || typeof corrected !== 'boolean' || typeof withheld !== 'boolean') return invalid();
    if (code !== null && (!code || typeof code !== 'object' || code.commit !== null && (typeof code.commit !== 'string' || !/^[0-9a-f]{40,64}$/i.test(code.commit))
      || code.reason !== null && code.reason !== 'apart' && code.reason !== 'unknown')) return invalid();
    return { cardId, title, done, at, changed, corrected, withheld, notes: checkedRunNotes({ notes }).notes, git: checkedRunGit(git ?? null),
      code: code && { commit: code.commit, reason: code.reason } };
  });
}
