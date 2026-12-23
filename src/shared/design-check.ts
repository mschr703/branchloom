import type { DesignDecision, DesignMode, SurfaceLimits, SurfaceRules, SurfaceSize } from './design-surface';

export interface DesignCheckSettings {
  /** Null follows the reviewer: larger work once one is chosen on this device, before that only suggestions. */
  mode: DesignMode | null;
  rules: SurfaceRules;
  limits: SurfaceLimits;
}
export const MAX_SURFACE_FILES = 100;
export const MAX_SURFACE_LINES = 100_000;

export interface DesignCheckSettingsView {
  projectId: string;
  revision: number;
  settings: DesignCheckSettings;
  /** What applies right now. */
  mode: DesignMode;
  reviewer: { id: string; name: string; kind: string } | null;
}

export type MissingWork = 'no-run' | 'running' | 'unreadable';
/** What a finished card changed on the surface, and what follows from it. */
export interface CardDesignCheck {
  cardId: string;
  projectId: string;
  decision: DesignDecision;
  /** Names at most eight files. */
  surface: SurfaceSize | null;
  missing: MissingWork | null;
  /** Work of others is in the same folder and cannot be told apart. */
  mixed: boolean;
  /** Earlier runs of this card are not part of what was read. */
  earlier: boolean;
  declined: boolean;
  fingerprint: string | null;
}

export type DesignCheckRequest = { projectId: string } & (
  { action: 'settings' }
  | { action: 'save'; revision: number; settings: DesignCheckSettings }
  | { action: 'card'; cardId: string }
  | { action: 'decline'; cardId: string; declined: boolean }
);
export type DesignCheckAnswer<T extends DesignCheckRequest> = T extends { action: 'settings' | 'save' } ? DesignCheckSettingsView : CardDesignCheck;
