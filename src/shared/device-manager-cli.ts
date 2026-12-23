import type { AgentPreset } from './types';

/** The byte limit of the request can still keep fewer. */
export const MAX_DEVICE_MANAGER_CARDS = 300;

/** Numbers identify only the rows of the preview that the owner confirmed. */
export interface DeviceManagerCard {
  number: number;
  title: string;
  column: string;
  activity: string;
  linked: boolean;
}

/** An approved card description as the agent receives it. The person sees exactly this before it is sent. */
export interface DeviceManagerDescription {
  number: number;
  state: typeof deviceManagerDescriptionStates[number];
  /** Missing where nothing is written or the text was held back. */
  text?: string;
}
export const deviceManagerDescriptionStates = ['complete', 'excerpt', 'empty', 'withheld'] as const;
/** An answer that rests on them stays with the person who asked. */
export const usesDescriptions = (descriptions?: readonly DeviceManagerDescription[]) => !!descriptions?.some(({ text }) => text);

export interface DeviceManagerInput {
  descriptions?: DeviceManagerDescription[];
  memory?: import('./manager-memory').ManagerFact[];
  effort?: import('./device-manager').DeviceManagerEffort;
  agent: AgentPreset;
  signal: AbortSignal;
  focused?: true;
  partial?: true;
  /** Only the selected run's dated coordinator report is supplied as activity. */
  runOnly?: true;
  /** Only the selected discipline and an explicitly previewed, optional public question. */
  blocker?: { topic: 'coordination' | 'design' | 'disclosure'; text?: string };
  advice?: import('./team-manager-specialists').TeamSpecialistNote[];
  question: string;
  cards: DeviceManagerCard[];
}

export interface DeviceManagerResult {
  /** One private, editable suggestion. The model never chooses a project, column or mutation. */
  draft?: { kind: 'before' | 'supplement'; target: number; text: string };
  answer: string;
  references: number[];
  proposals: Array<{
    cards: number[];
    relation: 'interface' | 'storage' | 'presentation' | 'tests' | 'shared' | 'order';
  }>;
}
