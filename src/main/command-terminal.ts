import { requireExitedTerminal, holdTerminalUntilExit, releaseExitedTerminal, terminalExitPending, recordTerminalObservation, rejectedBeforeLaunch } from './local-launch-observations';
import { pendingExits } from './local-session-occupancy';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { IPty } from 'node-pty';
import { spawn as ptySpawn } from './pty-process';
import type { CommandShell, CommandTerminal, CommandTerminalEvent } from '../shared/types';
import { StudioStore } from './store';
import { ensureCardWorktree } from './git-worktree';
import { assertNoWorkflowRound } from './workflow-round-ledger';

/** Fixed executable and argument lists; the project path is only a cwd. */
export function commandShellPlan(shell: CommandShell, systemRoot = process.env.SystemRoot ?? 'C:\\Windows', platform = process.platform): { executable: string; args: string[] } {
  if (platform !== 'win32') throw new Error('Das Befehlsterminal unterstützt derzeit Windows.');
  if (shell !== 'powershell' && shell !== 'cmd') throw new Error('Ungültige Shell.');
  const executable = shell === 'powershell'
    ? join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : join(systemRoot, 'System32', 'cmd.exe');
  if (!existsSync(executable) || !statSync(executable).isFile()) throw new Error(`${shell === 'powershell' ? 'PowerShell' : 'cmd.exe'} wurde nicht gefunden.`);
  return { executable, args: shell === 'powershell' ? ['-NoLogo', '-NoProfile', '-NoExit'] : ['/Q'] };
}

export class CommandTerminalRunner {
  private readonly processes = new Map<string, IPty>();
  private disposed = false;

  constructor(
    private readonly store: StudioStore,
    private readonly emit: (event: CommandTerminalEvent) => void,
    private readonly spawnPty: typeof ptySpawn = ptySpawn,
  ) {}

  start(input: { projectId: string; shell: CommandShell; cardId?: string | null }): CommandTerminal {
    if (this.disposed) throw new Error('Terminal-Laufzeit wurde beendet.');
    const project = this.store.project(input.projectId);
    assertNoWorkflowRound(this.store.db, project.id);
    requireExitedTerminal(this.store.db, project.id, input.cardId);
    if (this.store.db.prepare(`SELECT 1 FROM sessions WHERE project_id=@projectId AND id IN
      (SELECT value FROM json_each(@pendingExits)) LIMIT 1`).get({ projectId: project.id, ...pendingExits(this.store.db) }))
      throw new Error('Das Prozessende ist noch nicht bestätigt.');
    if (this.store.projectQueue(project.id).state === 'running') throw new Error('Projektwarteschlange zuerst pausieren, bevor das Befehlsterminal startet.');
    let cwd = project.path;
    let worktreePath: string | null = null;
    if (input.cardId) {
      const card = this.store.card(input.cardId);
      if (card.projectId !== project.id) throw new Error('Karte gehört zu einem anderen Projekt.');
      if (!this.store.cardWorktree(card.id)) throw new Error('Für diese Karte ist kein Worktree gespeichert.');
      if (this.store.runningSessionsForProject(project.id).some((session) => session.cardId === card.id)) throw new Error('Auf dieser Karte läuft noch ein Agent.');
      const worktree = ensureCardWorktree(this.store, card.id);
      cwd = worktree.cwd;
      worktreePath = worktree.path;
    }
    const plan = commandShellPlan(input.shell);
    const row = this.store.createCommandTerminal({ ...input, worktreePath });
    let child: IPty;
    try {
      child = this.spawnPty(plan.executable, plan.args, {
        cwd,
        env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
        cols: 100, rows: 30, name: 'xterm-256color',
      });
    } catch (error) {
      if (rejectedBeforeLaunch(error)) recordTerminalObservation(this.store, row.id, 'unstarted', null);
      else this.store.finishCommandTerminal(row.id, 'failed', null);
      throw error;
    }
    this.processes.set(row.id, child);
    this.emit({ terminalId: row.id, projectId: row.projectId, type: 'state', data: 'Terminal gestartet.', state: 'running' });
    child.onData((data) => {
      if (!data || !this.processes.has(row.id) || this.disposed) return;
      this.store.appendCommandOutput(row.id, data);
      this.emit({ terminalId: row.id, projectId: row.projectId, type: 'output', data });
    });
    child.onExit(({ exitCode }) => {
      this.processes.delete(row.id);
      const requested = releaseExitedTerminal(row.id);
      if (!this.store.db.open) return;
      if (this.disposed || this.store.commandTerminal(row.id).state !== 'running') {
        // A stop receipt is final only after this PTY's own onExit, including a synchronous kill.
        try { recordTerminalObservation(this.store, row.id, 'exited', exitCode); }
        catch { /* Missing evidence leaves automatic worktree updates blocked. */ }
        if (requested && !this.disposed) this.emit({ terminalId: row.id, projectId: row.projectId,
          type: 'state', data: 'Terminal gestoppt.', state: 'stopped', exitPending: false });
        return;
      }
      const state = exitCode === 0 ? 'exited' : 'failed';
      this.store.finishCommandTerminal(row.id, state, exitCode);
      this.emit({ terminalId: row.id, projectId: row.projectId, type: 'state', data: `Terminal beendet (${exitCode}).`, state });
    });
    return row;
  }

  write(input: { terminalId: string; data: string }): void {
    if (typeof input.data !== 'string' || !input.data || input.data.length > 4_096) throw new Error('Terminaleingabe muss zwischen 1 und 4096 Zeichen lang sein.');
    const child = this.processes.get(input.terminalId);
    if (!child || this.store.commandTerminal(input.terminalId).state !== 'running') throw new Error('Terminal läuft nicht.');
    child.write(input.data);
  }

  resize(input: { terminalId: string; cols: number; rows: number }): void {
    if (!Number.isInteger(input.cols) || !Number.isInteger(input.rows) || input.cols < 20 || input.cols > 300 || input.rows < 5 || input.rows > 100) {
      throw new Error('Terminalgröße muss zwischen 20–300 Spalten und 5–100 Zeilen liegen.');
    }
    const child = this.processes.get(input.terminalId);
    if (!child || this.store.commandTerminal(input.terminalId).state !== 'running') throw new Error('Terminal läuft nicht.');
    if (child.cols !== input.cols || child.rows !== input.rows) child.resize(input.cols, input.rows);
  }

  stop(terminalId: string): void {
    const child = this.processes.get(terminalId);
    if (!child) throw new Error('Terminal läuft nicht.');
    const row = this.store.finishCommandTerminal(terminalId, 'stopped', null);
    this.processes.delete(terminalId);
    holdTerminalUntilExit(row.id); // kill may call onExit synchronously.
    try { child.kill(); }
    finally {
      // A synchronous exit already sent the final state. Do not undo it.
      if (terminalExitPending(row.id)) this.emit({ terminalId, projectId: row.projectId,
        type: 'state', data: 'Terminal wird beendet.', state: 'stopped', exitPending: true });
    }
  }

  dispose(): void {
    for (const id of [...this.processes.keys()]) this.stop(id);
    this.disposed = true;
  }
}
