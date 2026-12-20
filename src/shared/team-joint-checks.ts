import type { JointOpen, JointResult } from './team-joint-result';

export const MAX_ROUTE_PAGES = 4;
export const MAX_MANUAL_STEPS = 8;
export type ManualStep = { expected: string; observed: string; state: 'passed' | 'failed' | 'open' };
export type JointCheckRequest = JointOpen & (
  { action: 'list' } |
  { action: 'route'; pages: string[] } |
  { action: 'manual'; steps: ManualStep[]; witnessed: true }
);
export type RouteStepState = 'visible' | 'missing-page' | 'missing-target' | 'missing-link' | 'inconclusive' | 'skipped';
export type RouteCheck = {
  source: 'route';
  pages: string[];
  desktop: RouteStepState[];
  mobile: RouteStepState[];
};
export type JointCheck = (RouteCheck | { source: 'manual'; steps: ManualStep[] }) & {
  id: string;
  checkedAt: string;
  commit: string;
  baseCommit: string;
  revision: number;
  fingerprint: string;
  contributions: JointResult['contributions'];
};
export interface JointChecks {
  localChecks?: import('./team-joint-check-status').LocalCheckSelection | null;
  commit: string;
  fingerprint: string;
  pages: string[];
  history: JointCheck[];
}
