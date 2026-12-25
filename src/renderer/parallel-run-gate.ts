import type { CardRunGate } from '../shared/parallel-runs';

/** Two agents never share the project folder. `heldBy` names the card that works in it right now, null means that this card
 * would have to work in it next to others. Where only one agent runs at a time, a free place always comes with a free folder. */
export function startFolderConflict(gate: CardRunGate | null, ownFolder: boolean): { heldBy: string | null } | null {
  if (!gate || gate.runningCount === 0 || gate.capacity === 1) return null;
  const holder = gate.running.find((run) => !run.worktreePath);
  return holder ? { heldBy: holder.title } : ownFolder ? null : { heldBy: null };
}
