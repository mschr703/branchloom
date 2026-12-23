import type { AgentPreset, ColumnEffort } from './types';

/** What a column of this device does with a card. Changing it never starts, stops or moves anything. */
export interface PhaseRules {
  /** `auto` is the automatic start saved at the column. `ask` offers the run and waits for the person. */
  start: 'none' | 'ask' | 'auto';
  /** `read-only` narrows every run in this column. A column never widens the rights of an agent. */
  access: 'profile' | 'read-only';
}

/** An entry that waits for the person. `entry` names this one arrival, so an approval counts once. */
export interface PhaseWait { kind: 'start'; columnId: string; entry: string; since: string; agentId: string }

export interface PhasePreview {
  entry: {
    /** `here`: the card is already in this column. `reference`: it is information, not a task. */
    outcome: 'nothing' | 'asks' | 'starts' | 'here' | 'reference';
    agent: { id: string; name: string; model: string | null; effort: ColumnEffort | null } | null;
    /** The card keeps its own agent instead of following the column. */
    fixed: boolean;
    own: boolean | null;
    /** What would stop the start right now. */
    blockers: string[];
  };
  turnEnd: { outcome: 'stays' } | { outcome: 'moves'; column: { id: string; name: string } };
  leave: { outcome: 'free' } | { outcome: 'reviewed'; open: number };
}

/** Rules as a snapshot shows them. Without an entry only the automatic start of the column counts. */
export const columnRules = (rules: Record<string, PhaseRules> | undefined, column: { id: string; autoStart: boolean }): PhaseRules =>
  rules?.[column.id] ?? { start: column.autoStart ? 'auto' : 'none', access: 'profile' };

/** Only these programs have switches that keep them from changing files. */
export const canOnlyRead = (kind: AgentPreset['kind']): boolean => kind === 'codex' || kind === 'claude';
