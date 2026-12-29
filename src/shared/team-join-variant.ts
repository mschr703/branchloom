import type { JointResult } from './team-joint-result';
import type { TeamManagerCheck } from './team-manager-coordination';
import { validManagerCheck } from './team-manager-check-validation';
import { joinTarget, readJoinPoint, samePoint, validPoint, type JoinPoint } from './team-join-point';

type Position = Pick<JoinPoint, 'x' | 'y' | 'z'>;
export type JoinBasis = { owner: JoinPoint; other: JoinPoint; ownerFile: string; otherFile: string };
export type JoinLimit = { fixed: JoinPoint; minRadius: number; maxGrade: number };
export type JoinCurve = { controls: [Position, Position, Position, Position]; minRadius: number | null; maxGrade: number };
export type JoinVariant = {
  end: JoinPoint;
  move: Position & { rotation: number };
  curve?: JoinCurve;
};
export type JoinIssue = 'invalid' | 'unchanged' | 'unit' | 'profile' | 'direction' | 'radius' | 'grade' | 'bounds' | 'connection';

/** Only the two complete files of a passed, approved joint checkout supply the baseline.
 * Other changed files, including unrelated objects and manual work, are never part of a variant. */
export function joinBasis(check: TeamManagerCheck | undefined, result: JointResult): JoinBasis | null {
  if (result.fieldTest?.kind !== 'join-point' || !result.fieldTest.passed ||
    !validManagerCheck(check, result.contributions.map(row => row.cardId)) || check.kind !== 'join-point') return null;
  const read = (file: string, cardId: string) => {
    const rows = result.files.filter(row => row.path === file);
    const row = rows[0];
    if (rows.length !== 1 || !row || row.cardId !== cardId || row.truncated || row.deleted ||
      row.bytes > 1024 || row.bytes !== new TextEncoder().encode(row.excerpt).length) return null;
    // Match the proof reader's UTF-8 decoding after verifying the exact excerpt length.
    return readJoinPoint(row.excerpt.replace(/^\uFEFF/, ''));
  };
  const owner = read(check.mappingFile, check.mappingCardId), other = read(check.recordsFile, check.recordsCardId);
  if (!owner || !other || !samePoint(owner, joinTarget(check, 'mapping')) ||
      !samePoint(other, joinTarget(check, 'records'))) return null;
  return { owner, other, ownerFile: check.mappingFile, otherFile: check.recordsFile };
}

const opposite = (point: JoinPoint): JoinPoint => ({ ...point, heading: (point.heading + 180) % 360 });
const compatible = (a: JoinPoint, b: JoinPoint) => a.unit === b.unit && a.width === b.width && a.height === b.height;

export function direction(heading: number) {
  const angle = heading * Math.PI / 180;
  const snap = (value: number) => Math.abs(value) < 1e-12 ? 0 : value;
  return { x: snap(Math.sin(angle)), z: snap(Math.cos(angle)) };
}

/** A cubic centreline between the last fixed point and the new end. Headings at the fixed
 * point and the end both face along the path. World Y changes linearly with the parameter.
 * No segment before that point is inferred, translated or regenerated. */
function curveTo({ fixed, minRadius, maxGrade }: JoinLimit, end: JoinPoint): JoinCurve | JoinIssue {
  if (!validPoint(fixed) || !compatible(fixed, end) || !Number.isFinite(minRadius) || minRadius <= 0 ||
    minRadius > 1_000_000 || !Number.isFinite(maxGrade) || maxGrade < 0 || maxGrade > 100) return 'invalid';
  const dx = end.x - fixed.x, dy = end.y - fixed.y, dz = end.z - fixed.z;
  const length = Math.hypot(dx, dz);
  if (!length) return 'direction';
  const from = direction(fixed.heading), into = direction(end.heading);
  const a = { x: fixed.x, y: fixed.y, z: fixed.z }, d = { x: end.x, y: end.y, z: end.z };
  const b = { x: a.x + from.x * length / 3, y: a.y + dy / 3, z: a.z + from.z * length / 3 };
  const c = { x: d.x - into.x * length / 3, y: d.y - dy / 3, z: d.z - into.z * length / 3 };
  if ([b, c].some(point => Math.max(Math.abs(point.x), Math.abs(point.z)) > 1_000_000)) return 'bounds';

  // The derivative is a convex combination of the three scaled control edges. A positive
  // projection along the chord bounds speed from below and rules out backtracking.
  // The middle edge projects to at least one chord length. Use local deltas so a
  // large world offset cannot make a straight slope exactly on the limit fail.
  const speed = Math.min(from.x * dx + from.z * dz, into.x * dx + into.z * dz);
  if (speed <= 1e-8) return 'direction';
  const grade = Math.abs(dy) * 100 / speed;
  if (grade > maxGrade) return 'grade';
  // The second derivative is linear. Bounding its norm at both ends bounds the planar
  // curvature over the entire interval, not just at a few samples.
  const midX = 3 * dx - length * (from.x + into.x), midZ = 3 * dz - length * (from.z + into.z);
  const turn = 2 * Math.max(...[from, into].map(dir => Math.hypot(midX - dir.x * length, midZ - dir.z * length)));
  const radius = turn === 0 ? null : speed * speed / turn;
  if (radius !== null && radius < minRadius) return 'radius';
  return { controls: [a, b, c, d], minRadius: radius, maxGrade: grade };
}

/** Replay the proposed change on the original end, then inspect the actual control polygon.
 * The entered headings constrain the horizontal tangents only. */
export function fitsJoin(previous: JoinPoint, measured: JoinPoint, { end, move, curve }: JoinVariant, fixed?: JoinPoint) {
  if (!validPoint(previous) || !validPoint(measured) || !validPoint(end) ||
      ![move.x, move.y, move.z, move.rotation].every(Number.isSafeInteger) ||
      move.rotation < -180 || move.rotation >= 180) return false;
  const applied = { ...previous, x: previous.x + move.x, y: previous.y + move.y, z: previous.z + move.z,
    heading: (previous.heading + move.rotation + 360) % 360 };
  if (!samePoint(applied, end) || !samePoint(opposite(end), measured)) return false;
  if (!fixed || !curve) return !fixed && !curve;
  if (!validPoint(fixed) || !compatible(fixed, end)) return false;
  const [a, b, c, d] = curve.controls;
  const span = Math.hypot(end.x - fixed.x, end.z - fixed.z);
  const at = (p: Position, target: JoinPoint) => p.x === target.x && p.y === target.y && p.z === target.z;
  const along = (from: Position, to: Position, heading: number) => {
    const dir = direction(heading);
    const x = to.x - from.x, z = to.z - from.z;
    // Allow roundoff only in the computed control edges. Measurements are exact integers.
    const epsilon = 32 * Number.EPSILON * 1_000_000;
    return Math.abs(3 * (x * dir.x + z * dir.z) - span) <= epsilon &&
      Math.abs(3 * (x * dir.z - z * dir.x)) <= epsilon &&
      Math.abs(3 * (to.y - from.y) - (end.y - fixed.y)) <= epsilon;
  };
  return span > 0 && at(a, fixed) && at(d, end) && along(a, b, fixed.heading) && along(c, d, end.heading);
}

/** Always derive from the two original readings. Repeating an observation cannot move the end twice. */
export function joinVariant(basis: JoinBasis, moved: JoinPoint, limit?: JoinLimit): JoinVariant | JoinIssue {
  if (!validPoint(moved) || !validPoint(basis.owner) || !validPoint(basis.other) ||
    !samePoint(opposite(basis.owner), basis.other)) return 'invalid';
  const old = basis.other;
  if (moved.unit !== old.unit) return 'unit';
  if (!compatible(moved, old)) return 'profile';
  const end = opposite(moved);
  if (samePoint(old, end)) return 'unchanged';
  const move = { x: end.x - old.x, y: end.y - old.y, z: end.z - old.z,
    rotation: (end.heading - old.heading + 540) % 360 - 180 };
  const curve = limit && curveTo(limit, end);
  if (typeof curve === 'string') return curve;
  const variant = curve ? { end, move, curve } : { end, move };
  return fitsJoin(old, moved, variant, limit?.fixed) ? variant : 'connection';
}
