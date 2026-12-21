import type Database from 'better-sqlite3';
import type { CodexWorkflowAccessMode, ProjectCodexWorkflowAccess, SetProjectCodexWorkflowAccessInput } from '../shared/project-agent-rights';
import type { StudioStore } from './store';

export function codexWorkflowProfileArgs(profileArgs: string[]): string[] {
  const normalized: string[] = [];
  for (let index = 0; index < profileArgs.length; index += 1) {
    const arg = profileArgs[index]!;
    if (arg === '--dangerously-bypass-approvals-and-sandbox') {
      throw new Error('Unbeaufsichtigte Codex-Workflows erlauben keinen Sandbox-Bypass.');
    }
    if (arg === '--approve-for-me') continue;
    if (arg === '--sandbox' || arg === '-s') {
      const mode = profileArgs[++index];
      if (mode !== 'workspace-write') throw new Error('Codex-Workflows mit automatischer Freigabe benötigen die workspace-write-Sandbox.');
      continue;
    }
    if (arg.startsWith('--sandbox=') || arg.startsWith('-s=')) {
      if (arg.slice(arg.indexOf('=') + 1) !== 'workspace-write') throw new Error('Codex-Workflows mit automatischer Freigabe benötigen die workspace-write-Sandbox.');
      continue;
    }
    // A stored interactive profile may contain --cd, --add-dir or -c options
    // that broaden an unattended run. Only these path-neutral flags carry over;
    // model and effort are supplied by the validated step/column settings.
    if (arg === '--ignore-user-config' || arg === '--skip-git-repo-check') {
      normalized.push(arg);
      continue;
    }
    throw new Error(`Unbeaufsichtigter Codex-Workflow unterstützt Profilargument ${arg} nicht. Modell und Effort in den Schritt-Einstellungen setzen.`);
  }
  return normalized;
}

export function installProjectAgentRights(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_codex_workflow_access (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('workspace', 'full')),
    updated_at TEXT NOT NULL
  );`);
}

export function projectCodexWorkflowAccess(store: StudioStore, projectId: string): ProjectCodexWorkflowAccess {
  store.project(projectId);
  const row = store.db.prepare('SELECT mode FROM project_codex_workflow_access WHERE project_id = ?')
    .get(projectId) as { mode: CodexWorkflowAccessMode } | undefined;
  return { projectId, mode: row?.mode ?? 'workspace' };
}

export function setProjectCodexWorkflowAccess(store: StudioStore, input: SetProjectCodexWorkflowAccessInput): ProjectCodexWorkflowAccess {
  if (!input || typeof input.projectId !== 'string' || !['workspace', 'full'].includes(input.mode)) {
    throw new Error('Invalid Codex workflow access mode.');
  }
  return store.db.transaction(() => {
    store.project(input.projectId);
    const previous = projectCodexWorkflowAccess(store, input.projectId);
    if (input.mode === 'full' && previous.mode !== 'full' && input.acknowledgeFullAccess !== true) {
      throw new Error('Explicit acknowledgement is required before enabling full Codex workflow access.');
    }
    if (store.projectQueue(input.projectId).state === 'running') {
      throw new Error('Pause the project queue before changing Codex workflow access.');
    }
    store.db.prepare(`INSERT INTO project_codex_workflow_access (project_id, mode, updated_at)
      VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`)
      .run(input.projectId, input.mode, new Date().toISOString());
    return projectCodexWorkflowAccess(store, input.projectId);
  }).immediate();
}
