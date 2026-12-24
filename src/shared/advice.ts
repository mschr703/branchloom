import type { AgentPreset } from './types';

/** The programs that can be held to the material they are given. The others cannot, so nobody asks them for advice. */
export const advicePrograms = ['codex', 'claude'] as const;
export type AdviceProgram = typeof advicePrograms[number];
export const isAdviceProgram = (kind: unknown): kind is AdviceProgram => advicePrograms.some(program => program === kind);

export const canAdvise = <T extends Pick<AgentPreset, 'enabled' | 'kind'>>(agent: T): agent is T & { kind: AdviceProgram } =>
  agent.enabled && isAdviceProgram(agent.kind);
