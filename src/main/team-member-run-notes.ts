import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import type { TeamMemberRun } from './team-workspace';

/** What the team chat needs to know of a run whose card came from there. */
export interface ChatStart { title: string; agent: string; agentId: string; model?: string; effort?: ColumnEffort; repository: boolean }
export interface RunNoteStart {
  kind: AgentPreset['kind'] | null;
  chat: ChatStart | null;
}
/** What the report of this run may say about files. The rules are those of a run that ended while Branchloom was open. */
export interface RunNoteRules { sharePaths: boolean; handoff: boolean }

/** The worker tells it each step of a run. Only the step before the claim may stop a start, because nothing is lost by then. */
export interface MemberRunTrace {
  claiming(run: TeamMemberRun, rules: RunNoteRules): void;
  launching(executable: string): void;
  launched(pid: number | undefined): void;
  /** The process is over. Only its report is still missing. */
  ended(): void;
  /** The report is saved or confirmed, or the card was never taken. */
  settled(): void;
  /** The worker has let go of the run. */
  close(): void;
}

export interface MemberRunNote {
  runId: string; workspaceId: string; projectId: string; cardId: string; actorId: string; deviceId: string; baseCommit: string;
  kind: AgentPreset['kind'] | null; chat: ChatStart | null; sharePaths: boolean; handoff: boolean;
  /** The Branchloom that ran it. */
  app: AppIdentity;
  executable: string | null; launchingAt: number | null;
  pid: number | null; spawnedAt: number | null; identifiedAt: number | null;
  endedAt: number | null; reportingAt: number | null; freedAt: number | null;
}
export interface AppIdentity { id: string; pid: number; startedAt: number; program: string }

interface Row {
  run_id: string; workspace_id: string; project_id: string; card_id: string; actor_id: string; device_id: string; base_commit: string;
  kind: AgentPreset['kind'] | null; chat_json: string | null; share_paths: 0 | 1; handoff: 0 | 1;
  app_id: string; app_pid: number; app_started_at: number; app_program: string;
  executable: string | null; launching_at: number | null; pid: number | null; spawned_at: number | null; identified_at: number | null;
  ended_at: number | null; reporting_at: number | null; freed_at: number | null;
}

const KEEP = 90 * 86_400_000;
const thisApp = (): AppIdentity => ({ id: randomUUID(), pid: process.pid, startedAt: Date.now() - process.uptime() * 1000, program: process.execPath });

/**
 * The runs on shared cards that this device has begun and not yet reported. They stay in its own database, so the next
 * start of Branchloom still knows them if it was closed or crashed in between.
 */
export class MemberRunNotes {
  private readonly working = new Set<string>();

  constructor(private readonly db: Database.Database, readonly app: AppIdentity = thisApp(), private readonly now = Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS team_member_run_notes (
      run_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, card_id TEXT NOT NULL, actor_id TEXT NOT NULL, device_id TEXT NOT NULL,
      base_commit TEXT NOT NULL, kind TEXT, chat_json TEXT, share_paths INTEGER NOT NULL, handoff INTEGER NOT NULL,
      app_id TEXT NOT NULL, app_pid INTEGER NOT NULL, app_started_at INTEGER NOT NULL, app_program TEXT NOT NULL,
      executable TEXT, launching_at INTEGER, pid INTEGER, spawned_at INTEGER, identified_at INTEGER,
      ended_at INTEGER, reporting_at INTEGER, freed_at INTEGER, created_at INTEGER NOT NULL
    );`);
    db.prepare('DELETE FROM team_member_run_notes WHERE created_at < ?').run(now() - KEEP);
  }

  /** For one start. Another Branchloom that already wrote down the same run keeps its note. */
  trace(start: RunNoteStart): MemberRunTrace {
    let runId: string | null = null;
    const change = (columns: string, ...values: unknown[]) => {
      if (runId && this.db.open) this.db.prepare(`UPDATE team_member_run_notes SET ${columns} WHERE run_id = ? AND app_id = ?`).run(...values, runId, this.app.id);
    };
    return {
      claiming: (run, rules) => {
        const written = this.db.prepare(`INSERT OR IGNORE INTO team_member_run_notes
          (run_id, workspace_id, project_id, card_id, actor_id, device_id, base_commit, kind, chat_json, share_paths, handoff, app_id, app_pid, app_started_at, app_program, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(run.id, run.workspaceId, run.projectId, run.cardId, run.actorId, run.deviceId, run.baseCommit,
          start.kind, start.chat && JSON.stringify(start.chat), Number(rules.sharePaths), Number(rules.handoff),
          this.app.id, this.app.pid, Math.round(this.app.startedAt), this.app.program, this.now());
        if (!written.changes) return;
        runId = run.id;
        this.working.add(runId);
        // The card has a new run, so nobody needs to hear about the one before.
        this.db.prepare('DELETE FROM team_member_run_notes WHERE card_id = ? AND run_id <> ? AND freed_at IS NOT NULL').run(run.cardId, run.id);
      },
      launching: executable => change('executable = ?, launching_at = ?', executable, this.now()),
      launched: pid => {
        // Without this the note still says that something was started.
        try { if (pid) change('pid = ?, spawned_at = launching_at, identified_at = ?', pid, this.now()); } catch { /* The agent works already. */ }
      },
      ended: () => { try { change('ended_at = ?', this.now()); } catch { /* The report follows either way. */ } },
      settled: () => { try { if (runId) this.drop(runId); } catch { /* The next look finds the finished run at the team. */ } },
      close: () => { if (runId) this.working.delete(runId); },
    };
  }

  /** Every run that no worker of this app looks after any more. */
  left(): MemberRunNote[] {
    if (!this.db.open) return [];
    return (this.db.prepare('SELECT * FROM team_member_run_notes WHERE freed_at IS NULL ORDER BY created_at').all() as Row[])
      .map(noteOf).filter(note => !this.working.has(note.runId));
  }

  /** Whether this device wrote the run down, also while it is still at work here. */
  has(runId: string): boolean { return this.working.has(runId) || !!this.db.prepare('SELECT 1 FROM team_member_run_notes WHERE run_id = ?').get(runId); }

  forCard(target: { workspaceId: string; projectId: string; cardId: string; actorId: string }): MemberRunNote | null {
    const row = this.db.prepare(`SELECT * FROM team_member_run_notes WHERE workspace_id = ? AND project_id = ? AND card_id = ? AND actor_id = ?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(target.workspaceId, target.projectId, target.cardId, target.actorId) as Row | undefined;
    return row && !this.working.has(row.run_id) ? noteOf(row) : null;
  }

  drop(runId: string): void { if (this.db.open) this.db.prepare('DELETE FROM team_member_run_notes WHERE run_id = ?').run(runId); }
  reporting(runId: string): void { this.db.prepare('UPDATE team_member_run_notes SET reporting_at = ? WHERE run_id = ?').run(this.now(), runId); }
  /** The card is free again. The note stays, so the card can say why. */
  freed(runId: string): void { this.db.prepare('UPDATE team_member_run_notes SET freed_at = ? WHERE run_id = ?').run(this.now(), runId); }
}

function noteOf(row: Row): MemberRunNote {
  return { runId: row.run_id, workspaceId: row.workspace_id, projectId: row.project_id, cardId: row.card_id, actorId: row.actor_id, deviceId: row.device_id,
    baseCommit: row.base_commit, kind: row.kind, chat: row.chat_json ? JSON.parse(row.chat_json) as ChatStart : null, sharePaths: row.share_paths === 1, handoff: row.handoff === 1,
    app: { id: row.app_id, pid: row.app_pid, startedAt: row.app_started_at, program: row.app_program },
    executable: row.executable, launchingAt: row.launching_at, pid: row.pid, spawnedAt: row.spawned_at, identifiedAt: row.identified_at,
    endedAt: row.ended_at, reportingAt: row.reporting_at, freedAt: row.freed_at };
}
