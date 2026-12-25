import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { cardTextHash } from '../../src/main/card-messages';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import type { Session } from '../../src/shared/types';
import { StudioStore } from '../../src/main/store';

export const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args],
  { cwd, encoding: 'utf8', windowsHide: true }).trim();
export const commit = (cwd: string, message = 'change') => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', message); };
export const lines = (count: number, text = 'line') => `${text}\n`.repeat(count);
export const put = (cwd: string, name: string, text: string | Buffer) => { mkdirSync(join(cwd, name, '..'), { recursive: true }); writeFileSync(join(cwd, name), text); };

/** A real, empty picture of this size. */
export function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4), check = Buffer.alloc(4);
    size.writeUInt32BE(data.length); check.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))), chunk('IEND', Buffer.alloc(0))]);
}

/** A project with one card and a simulated agent that leaves the same receipts as a real one. */
export function finishedCard({ title = 'Shop page', description = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-finished-card-'));
  const repo = join(root, 'repo');
  mkdirSync(repo); mkdirSync(join(root, 'data'));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  put(repo, 'page.css', lines(10));
  commit(repo, 'base');
  let store = new StudioStore(join(root, 'data', 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const cardId = store.createCard({ projectId, columnId, title, description }).id;
  const agentId = store.saveAgent({ name: 'Synthetic reviewer', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }).id;
  return {
    root, repo, projectId, columnId, cardId, agentId,
    get store() { return store; },
    folder: (card = cardId) => ensureCardWorktree(store, card).path,
    reopen() { store.close(); store = new StudioStore(join(root, 'data', 'studio.sqlite')); return store; },
    /** The agent starts and has not finished yet. */
    begin({ card = cardId, own = true } = {}) {
      const cwd = own ? ensureCardWorktree(store, card).path : repo;
      const session = store.createSession({ cardId: card, agentId: store.agents()[0]!.id, worktreePath: own ? cwd : null });
      recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot', configuredModel: null,
        configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(cwd, own ? 'card-worktree' : 'project') });
      return session;
    },
    async finish(session: Session, work: (cwd: string) => void, exit = 0) {
      const cwd = session.worktreePath ?? repo;
      work(cwd);
      store.finishSession(session.id, exit === 0 ? 'exited' : 'failed', exit);
      await recordSessionGitResult(store, session.id, cwd);
      const at = new Date().toISOString();
      store.db.prepare(`INSERT OR REPLACE INTO session_finalizations(session_id, process_exited_at, process_exit_code, git_capture_state, git_capture_finished_at)
        VALUES (?, ?, ?, 'captured', ?)`).run(session.id, at, exit, at);
      return session.id;
    },
    run(work: (cwd: string) => void, { exit = 0, ...where }: { card?: string; own?: boolean; exit?: number } = {}) { return this.finish(this.begin(where), work, exit); },
    /** A message the person sent on the card, which the last run got. */
    write(body: string) {
      const { title, description } = store.card(cardId);
      store.db.prepare(`INSERT INTO card_conversation_turns (id, project_id, card_id, session_id, body, delivery, created_at, task_hash) VALUES (?, ?, ?, ?, ?, 'started', ?, ?)`)
        .run(randomUUID(), projectId, cardId, store.latestSession(cardId)!.id, body, new Date().toISOString(), cardTextHash(title, description));
    },
    /** A saved page call of the browser check. */
    page(width: number, height: number, { card = cardId, minutes = 1, image = png(width, height) as Buffer | null } = {}) {
      const at = new Date(Date.now() + minutes * 60_000).toISOString();
      const id = `${width}-${height}-${minutes}-${card}`;
      store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, final_url, started_at, ended_at, status, diagnostics_json, screenshot_png, viewport_width, viewport_height)
        VALUES (?, ?, ?, 'http://127.0.0.1:5173/', 'http://127.0.0.1:5173/', ?, ?, 'clean', '[]', ?, ?, ?)`).run(id, card, projectId, at, at, image, width, height);
      return id;
    },
    remove() { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); },
  };
}
