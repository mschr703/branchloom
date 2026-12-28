import type { ModelPart, Vec } from '../shared/block-model';
import { studioParts } from '../shared/block-model-roblox';
import type { WorkBox } from '../shared/build-area';

const axes = [0, 1, 2] as const;
const dot = (a: number[], b: number[]) => axes.reduce<number>((v, k) => v + a[k]! * b[k]!, 0);

/** Transform all three oriented half axes per part. Checking just the origin would let
 * a large, rotated or mirrored part extend into a protected region. */
export function worldBoxes(frame: readonly number[], parts: ModelPart[]): WorkBox[] {
  const basis = axes.map(i => frame.slice(3 + 3*i, 6 + 3*i));
  return studioParts(parts).map(part => ({
    at: axes.map(i => frame[i]! + dot(basis[i]!, part.at)) as Vec,
    size: axes.map(i => axes.reduce<number>((total,j) => total + part.size[j]! *
      Math.abs(dot(basis[i]!, part.rows.map(row => row[j]!))), 0)) as Vec,
  }));
}

export const localFrame = [0,0,0, 1,0,0, 0,1,0, 0,0,1];
