import type { ResultPictureScope } from './result-pictures';

/** What an explanation can rest on: the text of the card, what the person wrote to the agent, what the agent reported,
 * what Git and the version before say, the notes from Roblox Studio, and how the run ended. */
export const explanationSources = ['card', 'messages', 'report', 'changes', 'studio', 'end'] as const;
export type ExplanationSource = typeof explanationSources[number];

export interface RunExplanation {
  /** What was done, sentence by sentence. */
  did: string[];
  /** Empty when nobody wrote down a reason. */
  why: string[];
  /** Only what the sentences really name. */
  sources: ExplanationSource[];
  /** The agent that wrote it, which can be another one than the agent of the run. */
  by: string;
  at: string;
}

export interface RunExplanationScope extends ResultPictureScope { cardId: string; runId: string }
export type RunExplanationCall = RunExplanationScope & { /** Of the app. The answer is kept for each. */ language: string } & (
  /** Costs nothing. */ { action: 'read' } |
  /** One question to an agent, unless the answer is already there. Waits for it, also when somebody asked before. */
  { action: 'ask'; readerId?: string; /** Of the card, when only the team server knows it. */ revision?: number } |
  { action: 'stop' });

export interface RunExplanationView {
  explanation: RunExplanation | null;
  asking: boolean;
  /** Nothing is left of this run that could be explained. No agent was asked. */
  nothing?: true;
  failure?: { by: string; message: string };
  /** The agents that can be asked, with the one that is asked first. */
  readers: Array<{ id: string; name: string }>;
  readerId: string | null;
}
