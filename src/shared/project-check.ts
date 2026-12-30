/** Personal, opt-in acceptance of the combined result. Team identity must be confirmed again on every operation. */
export interface ProjectCheckScope { projectId: string; workspaceId?: string; expectedMemberId?: string }
export interface ProjectCheckTarget { kind: 'studio' | 'project' | 'site'; id: string; name: string }
export interface ProjectCheckStep {
  manual?: { status: 'pass' | 'fail'; detail: string };
  action: 'page' | 'click' | 'visible' | 'text' | 'seated' | 'standing' | 'camera' | 'moving' | 'visiblePart';
  target: string;
  expected: string;
}
export interface ProjectCheckObservation { status: 'pass' | 'fail' | 'untested'; detail: string }
export interface ProjectCheckConfig {
  language?: string;
  goal: string;
  agentId: string;
  target: ProjectCheckTarget;
  steps: ProjectCheckStep[];
  automatic: boolean;
  repair: boolean;
  maxRounds: number;
  maxCalls: number;
}
export type ProjectCheckPhase = 'idle' | 'planning' | 'ready' | 'checking' | 'waiting' | 'passed' | 'failed' | 'untested' | 'stopped' | 'error';
export interface ProjectCheckReport {
  steps?: ProjectCheckStep[];
  target?: ProjectCheckTarget;
  at: number;
  phase: 'passed' | 'failed' | 'untested';
  summary: string;
  observations: ProjectCheckObservation[];
  /** A newer project snapshot exists. Never use this observation to create work for it. */
  superseded?: boolean;
  /** Measurements are available but the reviewer could not complete its assessment. */
  analysisMissing?: boolean;
  repair?: { id: string; title: string };
}
export interface ProjectCheckView {
  profiles: { id: string; name: string }[];
  targets: ProjectCheckTarget[];
  canRepair: boolean;
  config?: ProjectCheckConfig;
  phase: ProjectCheckPhase;
  message: string;
  history: ProjectCheckReport[];
  calls: number;
  revision: string;
}
export interface ProjectCheckRequest {
  scope: ProjectCheckScope;
  action: 'view' | 'targets' | 'plan' | 'run' | 'stop' | 'retry' | 'repair';
  /** Required for all mutations. A retry preserves the plan and budgets. */
  revision?: string;
  config?: ProjectCheckConfig;
}
