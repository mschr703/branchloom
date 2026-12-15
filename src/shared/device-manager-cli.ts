import type { AgentPreset } from './types';

/** Numbers identify only the rows of the preview that the owner confirmed. */
export interface DeviceManagerCard {
  number: number;
  title: string;
  column: string;
  activity: string;
  linked: boolean;
}

export interface DeviceManagerInput {
  agent: AgentPreset;
  signal: AbortSignal;
  question: string;
  cards: DeviceManagerCard[];
}

export interface DeviceManagerResult {
  answer: string;
  references: number[];
  proposals: Array<{
    cards: number[];
    relation: 'interface' | 'storage' | 'presentation' | 'tests' | 'shared' | 'order';
  }>;
}
