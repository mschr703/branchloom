import type Database from 'better-sqlite3';
import { MAX_DEVICE_RUNS, type DeviceRunning, type SlotWaitReason } from '../shared/device-runs';
import { occupiedSessions, pendingExits } from './local-session-occupancy';

export const DEVICE_FULL = 'Obergrenze dieses Geräts erreicht';
export const SLOT_WAIT_TEXT: Record<SlotWaitReason, string> = {
  device: 'Wartet auf einen freien Platz auf diesem Gerät.',
  project: 'Wartet auf einen freien Platz in diesem Projekt.',
  review: 'Wartet, bis die Vorgängerkarte geprüft ist.',
  studio: 'Wartet auf Roblox Studio.',
};

export interface MemberRun { workspaceId: string; projectId: string; cardId: string }
export interface HeldMemberRun extends MemberRun { startedAt: string }
export interface SlotWait { reason: SlotWaitReason; since: string }

/** The choice belongs to this computer. Project packages and teams never carry it. */
export function installDeviceRuns(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS device_run_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    max_running INTEGER CHECK (max_running IS NULL OR max_running BETWEEN 1 AND ${MAX_DEVICE_RUNS})
  );`);
}

export function deviceRunLimit(db: Database.Database): number | null {
  const row = db.prepare('SELECT max_running FROM device_run_settings WHERE id = 1').get() as { max_running: number | null } | undefined;
  return row?.max_running ?? null;
}

/** Applies to later starts only. Nothing here can end a run that is already active. */
export function setDeviceRunLimit(db: Database.Database, limit: number | null): number | null {
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > MAX_DEVICE_RUNS))
    throw new Error(`Die Obergrenze für dieses Gerät muss zwischen 1 und ${MAX_DEVICE_RUNS} liegen.`);
  db.prepare(`INSERT INTO device_run_settings (id, max_running) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET max_running = excluded.max_running`).run(limit);
  return limit;
}

// A shared run of this device has no local session row. It ends with the app, so memory is the honest place for it.
const memberRuns = new WeakMap<Database.Database, Set<HeldMemberRun>>();

export function heldMemberRuns(db: Database.Database): HeldMemberRun[] {
  return [...memberRuns.get(db) ?? []];
}

/** A design review is an agent too, but no run of the card. As a session it would make an approval invalid. A test of the card takes the same place. */
export interface HeldReview { id: string; projectId: string; cardId: string; agentName: string; startedAt: string; look: NonNullable<DeviceRunning['look']>; stopping: () => boolean }
const reviewRuns = new WeakMap<Database.Database, Set<HeldReview>>();

export function heldReviews(db: Database.Database): HeldReview[] {
  return [...reviewRuns.get(db) ?? []];
}

/** The start of a person that has its place already, while its folder is still being prepared. No session says so yet. */
export interface HeldStart { projectId: string; cardId: string }
const startRuns = new WeakMap<Database.Database, Set<HeldStart>>();

export const heldStarts = (db: Database.Database): HeldStart[] => [...startRuns.get(db) ?? []];

export function holdStart(db: Database.Database, start: HeldStart): () => void {
  const starts = startRuns.get(db) ?? startRuns.set(db, new Set()).get(db)!;
  starts.add(start);
  return () => { starts.delete(start); };
}

export function deviceRunCount(db: Database.Database): number {
  const local = db.prepare(`SELECT count(*) FROM ${occupiedSessions}`).pluck().get(pendingExits(db)) as number;
  return local + (memberRuns.get(db)?.size ?? 0) + (reviewRuns.get(db)?.size ?? 0) + (startRuns.get(db)?.size ?? 0);
}

/** The agents that end together with the app. A check that only runs the tests of a card takes a place, but is none. */
export function workingAgentCount(db: Database.Database): number {
  return deviceRunCount(db) - heldReviews(db).filter(review => review.look === 'npm').length;
}

export function deviceFullMessage(running: number, limit: number): string {
  return `${DEVICE_FULL}: ${running} von ${limit} Plätzen belegt.`;
}

function hold<T>(all: WeakMap<Database.Database, Set<T>>, db: Database.Database, run: T): () => void {
  const limit = deviceRunLimit(db);
  const running = deviceRunCount(db);
  if (limit !== null && running >= limit) throw new Error(deviceFullMessage(running, limit));
  const runs = all.get(db) ?? new Set();
  all.set(db, runs);
  runs.add(run);
  return () => { runs.delete(run); };
}

/** Takes the slot before any remote preparation. The returned function gives it back. A local check without an agent takes none. */
export function holdMemberRun(db: Database.Database, run: MemberRun, startsAgent = true): () => void {
  return startsAgent ? hold(memberRuns, db, { ...run, startedAt: new Date().toISOString() }) : () => {};
}

export const holdReview = (db: Database.Database, review: HeldReview): (() => void) => hold(reviewRuns, db, review);

// Whoever began to wait first is first in the map. A restart pauses all routes, so no line has to survive it.
const lines = new WeakMap<Database.Database, Map<string, SlotWait>>();
const queueKey = (projectId: string) => `queue:${projectId}`;

/** Only work that is still switched on keeps its place. */
export function slotLine(db: Database.Database): Map<string, SlotWait> {
  const line = lines.get(db) ?? new Map<string, SlotWait>();
  lines.set(db, line);
  for (const key of line.keys()) {
    const active = key.startsWith('queue:')
      ? db.prepare("SELECT 1 FROM project_queues WHERE project_id = ? AND state = 'running'").get(key.slice('queue:'.length))
      : db.prepare("SELECT 1 FROM workflows WHERE id = ? AND state = 'running'").get(key);
    if (!active) line.delete(key);
  }
  return line;
}

/** Null means that this work may start now. Otherwise it keeps its place and the reason is returned. */
export function waitForSlot(db: Database.Database, work: { workflowId: string } | { projectId: string },
  gate: { capacity: number; runningCount: number; waitsForReview?: boolean; studio?: string | null }): SlotWaitReason | null {
  const key = 'workflowId' in work ? work.workflowId : queueKey(work.projectId);
  const line = slotLine(db);
  const limit = deviceRunLimit(db);
  let reason: SlotWaitReason | null = null;
  if (gate.waitsForReview) reason = 'review';
  else if (gate.runningCount >= gate.capacity) reason = 'project';
  else if (gate.studio) reason = 'studio';
  else if (limit !== null) {
    let ahead = 0;
    for (const [other, wait] of line) {
      if (other === key) break;
      if (wait.reason === 'device') ahead += 1;
    }
    if (ahead >= limit - deviceRunCount(db)) reason = 'device';
  }
  if (reason) line.set(key, { reason, since: line.get(key)?.since ?? new Date().toISOString() });
  return reason;
}

export function leaveSlotLine(db: Database.Database, work: { workflowId: string } | { projectId: string }): void {
  lines.get(db)?.delete('workflowId' in work ? work.workflowId : queueKey(work.projectId));
}

/** The claimed card continues at the place its queue had reached. */
export function passSlotTurn(db: Database.Database, projectId: string, workflowId: string): void {
  const line = lines.get(db);
  if (!line?.has(queueKey(projectId))) return;
  const entries = [...line].map(([key, wait]) => [key === queueKey(projectId) ? workflowId : key, wait] as const);
  line.clear();
  for (const [key, wait] of entries) line.set(key, wait);
}
