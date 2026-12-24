import type Database from 'better-sqlite3';
import type { ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import { requireTeamProjectCapability } from './team-workspace';

export const BOARD_STREAM_LIMIT = 'Too many open team board streams';
const TOTAL_LIMIT = 100;
/** Several windows and devices of one person, without letting that person use up every place. */
const MEMBER_LIMIT = 10;
/** Never slower than the three-second polling of an app without this connection. */
const CHECK_MS = 3_000;
/** At most two reloads per second and viewer while many cards change. */
const GAP_MS = 500;

type Listener = (projectId: string) => void;
const listeners = new WeakMap<Database.Database, Set<Listener>>();

/**
 * Follow the stored cards instead of single routes. This also covers changes the host makes in its own app.
 * The function runs inside the write, so it may only take a note and must never throw.
 */
function onBoardWrite(db: Database.Database, listener: Listener): () => void {
  let current = listeners.get(db);
  if (!current) {
    const added = new Set<Listener>();
    db.function('team_board_written', { directOnly: false }, (projectId: unknown) => {
      if (typeof projectId === 'string') for (const item of added) item(projectId);
      return null;
    });
    db.exec(['cards', 'columns', 'team_trello_ideas'].flatMap((table) => ['INSERT', 'UPDATE', 'DELETE'].map((change) =>
      `CREATE TEMP TRIGGER IF NOT EXISTS team_board_${table}_${change.toLowerCase()} AFTER ${change} ON main.${table}
        BEGIN SELECT team_board_written(${change === 'DELETE' ? 'OLD' : 'NEW'}.project_id); END;`)).concat(
      // A running report repeats every few seconds. Only a new state is worth an immediate reload.
      `CREATE TEMP TRIGGER IF NOT EXISTS team_board_run_insert AFTER INSERT ON main.team_member_runs
        BEGIN SELECT team_board_written(NEW.project_id); END;`,
      `CREATE TEMP TRIGGER IF NOT EXISTS team_board_run_update AFTER UPDATE OF state, stop_requested_at ON main.team_member_runs
        WHEN NEW.state IS NOT OLD.state OR NEW.stop_requested_at IS NOT OLD.stop_requested_at
        BEGIN SELECT team_board_written(NEW.project_id); END;`,
      // Releasing a card changes neither card, but everybody waits for exactly this news.
      ...['INSERT', 'DELETE'].map((change) => `CREATE TEMP TRIGGER IF NOT EXISTS team_board_release_${change.toLowerCase()} AFTER ${change} ON main.card_dependency_releases
        BEGIN SELECT team_board_written((SELECT project_id FROM main.cards WHERE id = ${change === 'DELETE' ? 'OLD' : 'NEW'}.child_card_id)); END;`)).join('\n'));
    listeners.set(db, current = added);
  }
  current.add(listener);
  return () => { current.delete(listener); };
}

type Watcher = { response: ServerResponse; credential: string; memberId: string; projectId: string; listenerId: string };
/** `last` uses the running clock. Setting the time of the host back must not hold a signal back. */
type Project = { seen: string; last: number; timer: NodeJS.Timeout | null };

/**
 * Tells open team boards that something changed. A signal never carries content. Every app then reads
 * the board with its own rights, so the signal cannot show more than the regular read.
 */
export class TeamBoardSignals {
  private readonly watchers = new Set<Watcher>();
  private readonly projects = new Map<string, Project>();
  private db: Database.Database | null = null;
  private check: NodeJS.Timeout | null = null;
  private forget: (() => void) | null = null;

  open(db: Database.Database, input: { response: ServerResponse; credential: string; projectId: string; listenerId: string }): void {
    const { response, credential, projectId, listenerId } = input;
    const memberId = requireTeamProjectCapability(db, credential, projectId, 'read').id;
    if (this.watchers.size >= TOTAL_LIMIT ||
      [...this.watchers].filter((item) => item.memberId === memberId).length >= MEMBER_LIMIT) throw new Error(BOARD_STREAM_LIMIT);
    this.start(db);
    const watcher: Watcher = { response, credential, memberId, projectId, listenerId };
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
    this.watchers.add(watcher);
    if (!this.projects.has(projectId)) this.projects.set(projectId, { seen: this.stamp(), last: -GAP_MS, timer: null });
    response.on('close', () => this.remove(watcher));
    // The app reads once after this frame. Nothing between its first read and this connection is lost.
    response.write('event: ready\ndata: {}\n\n');
  }

  close(listenerId: string): void {
    for (const watcher of [...this.watchers]) if (watcher.listenerId === listenerId) this.end(watcher);
  }

  private start(db: Database.Database): void {
    if (this.db === db) return;
    this.stop();
    this.db = db;
    this.forget = onBoardWrite(db, (projectId) => this.schedule(projectId));
    this.check = setInterval(() => this.regularCheck(), CHECK_MS);
    this.check.unref();
  }

  private stop(): void {
    this.forget?.(); this.forget = null;
    if (this.check) clearInterval(this.check);
    this.check = null;
    this.db = null;
  }

  /** Changes on this connection and by other processes with the same database. */
  private stamp(): string {
    return `${this.db!.prepare('SELECT total_changes()').pluck().get()}:${this.db!.pragma('data_version', { simple: true })}`;
  }

  /** Runs inside a database write. The timer fires after that write is stored or rolled back. */
  private schedule(projectId: string): void {
    const project = this.projects.get(projectId);
    if (!project || project.timer) return;
    project.timer = setTimeout(() => this.signal(projectId), Math.max(0, project.last + GAP_MS - performance.now()));
    project.timer.unref();
  }

  private signal(projectId: string): void {
    const project = this.projects.get(projectId);
    if (!project || !this.db) return;
    if (project.timer) clearTimeout(project.timer);
    project.timer = null;
    project.last = performance.now();
    try { project.seen = this.stamp(); }
    catch { /* A busy store is read again by the next regular check. */ }
    this.write(projectId, 'event: board\ndata: {}\n\n');
  }

  private regularCheck(): void {
    let now: string;
    try { now = this.stamp(); }
    catch { now = ''; }
    for (const [projectId, project] of [...this.projects]) {
      if (now && project.seen !== now) this.signal(projectId);
      // The line keeps the connection open and also ends it for people who lost access.
      else this.write(projectId, ': open\n\n');
    }
  }

  private write(projectId: string, frame: string): void {
    for (const watcher of [...this.watchers]) {
      if (watcher.projectId !== projectId) continue;
      if (this.allowed(watcher)) watcher.response.write(frame);
      else this.end(watcher);
    }
  }

  private allowed(watcher: Watcher): boolean {
    try {
      return Boolean(this.db) && watcher.response.writable && watcher.response.writableLength <= 64 * 1024 &&
        requireTeamProjectCapability(this.db!, watcher.credential, watcher.projectId, 'read').id === watcher.memberId;
    } catch { return false; }
  }

  private end(watcher: Watcher): void {
    this.remove(watcher);
    watcher.response.end();
  }

  private remove(watcher: Watcher): void {
    if (!this.watchers.delete(watcher)) return;
    if (![...this.watchers].some((item) => item.projectId === watcher.projectId)) {
      const project = this.projects.get(watcher.projectId);
      if (project?.timer) clearTimeout(project.timer);
      this.projects.delete(watcher.projectId);
    }
    if (!this.watchers.size) this.stop();
  }
}
