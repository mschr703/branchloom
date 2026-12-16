import type { DiffLine } from './diff-review';
import type { JointOpen } from './team-joint-result';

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
}

/** Rendered locally on demand. No source markup, filesystem path or server URL for the browser to load. */
export interface JointProjectPreview {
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
