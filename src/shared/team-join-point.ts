import type { TeamManagerCheck, TeamManagerProof } from './team-manager-coordination';

/** Shared world coordinates. Y is up. Outward headings run from +Z (0°) towards +X (90°). */
export interface JoinPoint {
  unit: 'm' | 'cm' | 'stud';
  x: number;
  y: number;
  z: number;
  heading: number;
  width: number;
  height: number;
}

export const dimensions = ['x', 'y', 'z', 'heading', 'width', 'height'] as const;

export function validPoint(input: unknown): input is JoinPoint {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || Object.keys(input).length !== 7) return false;
  const point = input as JoinPoint;
  return Object.hasOwn(point, 'unit') && ['stud', 'cm', 'm'].includes(point.unit) &&
    dimensions.every(key => Object.hasOwn(point, key) && Number.isSafeInteger(point[key]) && Math.abs(point[key]) <= 1_000_000)
    && point.heading >= 0 && point.heading < 360 && point.width > 0 && point.height > 0;
}

/** The seven keys and the unit contain no colons. Count separators before JSON can hide
 * duplicate keys, and reject numbers that could round to the agreed integer. */
export function readJoinPoint(text: string): JoinPoint | null {
  if (typeof text !== 'string' || text.length > 1024 || text.split(':').length !== 8 ||
    /:(?!\s*(?:"(?:stud|m|cm)"|-?\d{1,7})\s*[,}])/.test(text)) return null;
  try {
    const point: unknown = JSON.parse(text);
    return validPoint(point) ? point : null;
  } catch { return null; }
}

export function samePoint(a: JoinPoint, b: JoinPoint): boolean {
  return a.unit === b.unit && dimensions.every(key => a[key] === b[key]);
}

/** Never use JSON property order to compare two contributions or a reloaded agreement. */
export function joinTarget(check: TeamManagerCheck, role: TeamManagerProof['role']): JoinPoint {
  if (check.kind !== 'join-point' || !validPoint(check.point)) throw new Error('Invalid attachment point.');
  const { unit, x, y, z, heading, width, height } = check.point;
  return { unit, x, y, z, heading: role === 'mapping' ? heading : (heading + 180) % 360, width, height };
}
