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
  notes: HandoffNotes | null;
  git: TeamEarlierRun['git'];
  correction?: TeamFinishedCorrection;
  /** A separate review of the current tree. Never a replacement grant to an old package. */
  reviewed?: { id: string; revision: number; paths: string[] };
  /** Whether its code is in the commit the next run starts from, and in which commit. Null if it left no code. */
  code: { commit: string | null; reason: 'apart' | 'unknown' | null } | null;
}

/** As many as one card can wait for. */
const MOST = 8;
const invalid = (): never => { throw Error('Team card results are invalid.'); };

/** The exact delivered files of an adopted single result. The original run report
 * remains historical and can name different paths or have no Git summary at all. */
export interface TeamFinishedCorrection {
  runId: string;
  transferId: string;
  revision: number;
  commit: string;
  paths: string[];
  /** A verified later basis. The original delivery's revision and commit never change. */
  carriedTo?: { commit: string; revision: number };
}

export function checkedFinishedCorrection(value: unknown, expected: string | null | undefined): TeamFinishedCorrection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const { runId, transferId, revision, commit, paths, carriedTo } = value as Partial<TeamFinishedCorrection>;
  if (!validManagerId(runId) || !validManagerId(transferId) || typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) || revision < 2 || typeof commit !== 'string' ||
    (carriedTo === undefined ? commit !== expected : !carriedTo || typeof carriedTo !== 'object' || Array.isArray(carriedTo) ||
      typeof carriedTo.commit !== 'string' || carriedTo.commit !== expected || carriedTo.commit.length !== commit.length ||
      !/^[0-9a-f]+$/.test(carriedTo.commit) || /^0+$/.test(carriedTo.commit) || carriedTo.commit === commit ||
      !Number.isSafeInteger(carriedTo.revision) || carriedTo.revision <= revision) ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) || /^0+$/.test(commit)) return invalid();
  return { runId, transferId, revision, commit, paths: checkedFinishedPaths(paths),
    ...(carriedTo && { carriedTo: { commit: carriedTo.commit, revision: carriedTo.revision } }) };
}

export function checkedFinishedPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || !paths.length || paths.length > 100) return invalid();
  const names = new Set<string>();
  for (const path of paths) {
    if (typeof path !== 'string' || !path.trim() || path.length > 300 || /[\\:\u0000-\u001f\u007f\ufffd]/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part))) return invalid();
    const key = path.normalize('NFC').toLowerCase();
    if (names.has(key)) return invalid();
    names.add(key);
  }
  return [...paths];
}

/** Read only known fields. A newer team server may say more. */
export function checkedFinishedCards(value: unknown): TeamFinishedCard[] {
  if (!Array.isArray(value) || value.length > MOST) return invalid();
  return value.map((item) => {
    const { cardId, title, done, at, changed, corrected, notes, git, code, correction, reviewed } = (item && typeof item === 'object' ? item : invalid()) as Partial<TeamFinishedCard>;
    if (!validManagerId(cardId) || typeof title !== 'string' || !title.trim() || title.length > 200 || done !== 'run' && done !== 'confirmed' && done !== 'user'
      || typeof at !== 'string' || at.length > 40 || at !== '' && Number.isNaN(Date.parse(at))
      || typeof changed !== 'boolean' || typeof corrected !== 'boolean') return invalid();
    if (code !== null && (!code || typeof code !== 'object' || code.commit !== null && (typeof code.commit !== 'string' || !/^[0-9a-f]{40,64}$/i.test(code.commit))
      || code.reason !== null && code.reason !== 'apart' && code.reason !== 'unknown')) return invalid();
    if (reviewed !== undefined && (!reviewed || !validManagerId(reviewed.id) ||
        !Number.isSafeInteger(reviewed.revision) || reviewed.revision < 2 || !at || done !== 'confirmed' || !code?.commit ||
        !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(code.commit) || /^0+$/.test(code.commit) || code.reason !== null ||
        changed || corrected || notes !== null || git !== null || correction !== undefined)) return invalid();
    return { cardId, title, done, at, changed, corrected, notes: checkedRunNotes({ notes }).notes, git: checkedRunGit(git ?? null),
      code: code && { commit: code.commit, reason: code.reason },
      ...(reviewed && { reviewed: { id: reviewed.id, revision: reviewed.revision, paths: checkedFinishedPaths(reviewed.paths) } }),
      ...(correction !== undefined && { correction: checkedFinishedCorrection(correction,
        done === 'run' && code?.reason === null ? code.commit : null) }) };
  });
}
