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

export interface DeviceManagerInput {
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
