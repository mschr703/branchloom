import type { Vec } from './block-model';

/** A short-lived geometric limit for an additive operation. It grants no access to the
 * objects defining its shape. Bounds are expressed in world space, not in selection order. */
export interface WorkBox { at: Vec; size: Vec }
export interface BuildArea { inside: WorkBox; except: WorkBox[] }
export type AreaCheck = 'outside' | 'protected' | 'fits' | 'invalid';

export function workBox(value: unknown): WorkBox | null {
  if (!value || typeof value !== 'object') return null;
  const { at, size } = value as WorkBox;
  if (![at, size].every(v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n))) ||
    !size.every(n => n > 0 && n <= 8192) || !at.every(n => Math.abs(n) <= 1_000_000)) return null;
  return { at: [...at], size: [...size] };
}

export function checkedArea(data: unknown): BuildArea | null {
  if (!data || typeof data !== 'object') return null;
  const a = data as BuildArea, inside = workBox(a.inside);
  if (!inside || !Array.isArray(a.except) || a.except.length > 12) return null;
  const except: WorkBox[] = [];
  for (const raw of a.except) {
    const box = workBox(raw);
    if (!box) return null;
    except.push(box);
  }
  return { inside, except };
}

export function fitsArea(parts: WorkBox[], requested: BuildArea): AreaCheck {
  const area = checkedArea(requested);
  if (!area || !Array.isArray(parts) || !parts.length || parts.length > 160) return 'invalid';
  const { inside, except } = area;
  for (const part of parts) {
    const p = workBox(part);
    if (!p) return 'invalid';
    if (p.at.some((c, i) => Math.abs(c-inside.at[i]!) + p.size[i]! / 2 > inside.size[i]! / 2)) return 'outside';
    if (except.some(box => !p.at.some((c, i) => Math.abs(c-box.at[i]!) > (box.size[i]! + p.size[i]!) / 2))) return 'protected';
  }
  return 'fits';
}
