import type { DiffLine } from './diff-review';
import type { JointOpen } from './team-joint-result';
import type { AnswerLanguage } from './answer-language';

export interface JointNote extends JointOpen {
  viewId: string;
  cardId: string;
  runId: string;
  mutationId: string;
  language: AnswerLanguage;
  text: string;
}
export type JointNoteResult = 'sent' | 'changed' | 'unsafe' | 'uncertain';
export const JOINT_NOTE_LIMIT = 1200;

const historyLabel = {
  de: 'Beobachtung aus einer früheren Probe', en: 'Observation from an earlier test',
  fr: 'Observation lors d’un essai précédent', 'zh-CN': '此前测试中的观察记录', ru: 'Наблюдение при предыдущей проверке',
};

/** The preview and the actual card message use the same historical reference. */
export function jointNoteBody({ language, commit, text }: Pick<JointNote, 'language' | 'commit' | 'text'>) {
  return historyLabel[language] + ' · ' + commit + '\n' + text.trim();
}

export interface JointProjectRequest extends JointOpen {
  /** A path selected from the verified HTML inventory. Never a URL or filesystem path. */
  page?: string;
  viewport?: 'desktop' | 'mobile';
}

export interface JointProjectLink {
  page: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const JOINT_PAGE_LINK_LIMIT = 64;

/** Distinct local HTML targets in one snapshot. Presence does not mean the target was rendered. */
export interface JointProjectLinkCheck {
  present: string[];
  missing: string[];
  limited: boolean;
}

export type JointProjectFrame =
  | { kind: 'image'; image: string; width: number; height: number; links: JointProjectLink[];
      clipped: boolean; incomplete: boolean; linkCheck?: JointProjectLinkCheck }
  | { kind: 'missing' | 'unavailable' | 'legacy' | 'failed' | 'script-shell' };

export interface JointProjectDiff {
  path: string;
  cardId: string;
  change: 'added' | 'deleted' | 'modified' | 'unknown';
  lines: DiffLine[];
  state: 'complete' | 'truncated' | 'unavailable' | 'legacy';
  /** Local proof for this card only, independent of any web preview. */
  noteViewId?: string;
}

export function hasJointTextChange(file: JointProjectDiff): boolean {
  return file.state === 'complete' && file.change !== 'unknown' &&
    file.lines.some(line => (line.kind === 'added' || line.kind === 'removed') && !!line.text.trim());
}

/** Rendered locally on demand. No source markup, filesystem path or server URL for the browser to load. */
export interface JointProjectPreview {
  /** Local to the owner session and the displayed copy. Absent for older clients or unavailable images. */
  noteViewId?: string;
  fingerprint: string;
  baseCommit: string;
  commit: string;
  viewport: 'desktop' | 'mobile';
  page: string | null;
  pages: string[];
  base: JointProjectFrame;
  current: JointProjectFrame;
  changes: JointProjectDiff[];
}
