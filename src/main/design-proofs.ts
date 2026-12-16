import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { DesignProof } from '../shared/design-guide';
import type { Session } from '../shared/types';
import { agentBrowserPolicy } from './agent-browser-policy';
import { designGuide } from './design-guide';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { checkedWhiteboardPng, MAX_WHITEBOARD_IMAGE_BYTES, MAX_WHITEBOARD_IMAGE_SOURCE_BYTES } from './whiteboard-images';

const PER_SCOPE = 8;
const LOCAL_BYTES = 96 * 1024 * 1024;

export function installDesignProofs(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS design_card_proofs (
    run_id TEXT PRIMARY KEY, session_id TEXT UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL, workspace_id TEXT, member_id TEXT, revision INTEGER NOT NULL,
    card_id TEXT NOT NULL, card_title TEXT NOT NULL, captured_at TEXT NOT NULL,
    source TEXT NOT NULL, png BLOB,
    CHECK((session_id IS NOT NULL AND member_id IS NULL AND workspace_id IS NULL)
       OR (session_id IS NULL AND member_id IS NOT NULL AND workspace_id IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS design_card_proofs_scope ON design_card_proofs(project_id, workspace_id, member_id);`);
}

type TeamScope = { workspaceId: string; memberId: string };
type ProofTarget = { id: string; projectId: string; cardId: string; cardTitle: string; revision: number; team?: TeamScope };
interface Slot { target: ProofTarget; path: string; fd: number; browser?: { origin: string; png: Buffer } }

/** Only read the descriptor created before launch. Never follow a path supplied by a model. */
function readSlot(slot: Slot): Buffer | null {
  const current = fstatSync(slot.fd);
  if (!current.isFile() || current.nlink !== 1 || current.size < 33 || current.size > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES) return null;
  const bytes = Buffer.alloc(current.size);
  for (let offset = 0; offset < bytes.length;) {
    const length = readSync(slot.fd, bytes, offset, bytes.length - offset, offset);
    if (!length) return null;
    offset += length;
  }
  checkedWhiteboardPng(bytes);
  return bytes;
}

function release(slot: Slot) {
  try {
    const current = fstatSync(slot.fd), entry = lstatSync(slot.path);
    if (entry.isFile() && current.dev === entry.dev && current.ino === entry.ino) unlinkSync(slot.path);
  } catch { /* The process may already have removed its temporary file. */ }
  finally { closeSync(slot.fd); }
}

export class DesignProofCollector {
  private slots = new Map<string, Slot>();
  constructor(private store: StudioStore, private normalize: (bytes: Buffer) => Buffer,
    private readonly byteLimit = LOCAL_BYTES) {}

  open(session: Session): string {
    const { workspaceId, approved } = designGuide(this.store, session.projectId);
    if (!approved?.requestScreenshot || approved.workspaceId !== workspaceId || projectPauseRequested(this.store, session.projectId)) return '';
    return this.create({ id: session.id, projectId: session.projectId, cardId: session.cardId,
      cardTitle: this.store.card(session.cardId).title, revision: approved.revision });
  }

  create(target: ProofTarget): string {
    if (this.slots.has(target.id)) throw new Error('Screenshot bereits angefordert.');
    const path = join(tmpdir(), 'branchloom-proof-' + randomUUID() + '.png');
    const fd = openSync(path, 'wx+', 0o600);
    this.slots.set(target.id, { target, path, fd });
    return path;
  }

  private permitted(slot: Slot): boolean {
    const { id, projectId, cardId, revision } = slot.target;
    if (slot.target.team) return false;
    const { workspaceId, approved } = designGuide(this.store, projectId);
    const session = this.store.session(id);
    return session.cardId === cardId && session.projectId === projectId && !this.store.card(cardId).archivedAt &&
      !projectPauseRequested(this.store, projectId) && approved?.requestScreenshot === true &&
      approved.workspaceId === workspaceId && approved.revision === revision;
  }

  browserCapture(id: string, origin: string): ((png: Buffer) => void) | undefined {
    const slot = this.slots.get(id);
    if (!slot || !this.permitted(slot)) return;
    return png => {
      if (this.slots.get(id) !== slot || !this.permitted(slot)) throw new Error('Screenshot-Freigabe abgelaufen.');
      checkedWhiteboardPng(png, MAX_WHITEBOARD_IMAGE_BYTES);
      slot.browser = { origin, png };
    };
  }

  finish(id: string, success: boolean) {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.slots.delete(id);
    try {
      const t = slot.target;
      if (!success || (!t.team && (!this.permitted(slot) || this.store.session(id).state !== 'exited'))) return;
      let png: Buffer | null = null;
      let source: DesignProof['source'] = 'missing';
      if (slot.browser && !t.team) {
        const policy = agentBrowserPolicy(this.store, t.projectId);
        if (policy.enabled && policy.origin === slot.browser.origin) { png = slot.browser.png; source = 'browser'; }
      }
      if (!png) {
        try {
          const raw = readSlot(slot);
          if (raw) {
            const normalized = this.normalize(raw);
            checkedWhiteboardPng(normalized, MAX_WHITEBOARD_IMAGE_BYTES);
            png = normalized; source = 'agent';
          }
        } catch { /* An invalid image cannot count as proof. */ }
      }
      this.store.db.transaction(() => {
        const scope = [t.projectId, t.team?.workspaceId ?? null, t.team?.memberId ?? null];
        if (png) {
          // Account for this scope's own rotation. Never evict another project's or member's files.
          const budget = this.store.db.prepare(`SELECT
            (SELECT coalesce(sum(length(png)), 0) FROM design_card_proofs) -
            (SELECT coalesce(sum(bytes), 0) FROM (SELECT length(png) AS bytes FROM design_card_proofs
              WHERE project_id = ? AND workspace_id IS ? AND member_id IS ? AND png IS NOT NULL
              ORDER BY rowid DESC LIMIT -1 OFFSET ?)) AS used`).get(...scope, PER_SCOPE - 1) as { used: number };
          if (budget.used + png.length > this.byteLimit) { source = 'storage'; png = null; }
        }
        this.store.db.prepare(`INSERT INTO design_card_proofs
          (run_id, session_id, project_id, workspace_id, member_id, revision, card_id, card_title, captured_at, source, png)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t.id, t.team ? null : t.id, t.projectId,
          t.team?.workspaceId ?? null, t.team?.memberId ?? null, t.revision, t.cardId, t.cardTitle, new Date().toISOString(), source, png);
        this.store.db.prepare(`DELETE FROM design_card_proofs WHERE rowid IN
          (SELECT rowid FROM design_card_proofs WHERE project_id = ? AND workspace_id IS ? AND member_id IS ?
            AND (png IS NULL) = ? ORDER BY rowid DESC LIMIT -1 OFFSET ?)`).run(...scope, png ? 0 : 1, PER_SCOPE);
      }).immediate();
    } finally { release(slot); }
  }
}

export function removeLocalProof(store: StudioStore, projectId: string, runId: string, team?: TeamScope): void {
  if (!team) store.project(projectId);
  store.db.prepare(`DELETE FROM design_card_proofs WHERE run_id = ? AND project_id = ? AND workspace_id IS ?
    AND member_id IS ?`).run(runId, projectId, team?.workspaceId ?? null, team?.memberId ?? null);
}

export function designProofs(store: StudioStore, projectId: string, team?: TeamScope): DesignProof[] {
  if (!team) store.project(projectId);
  const rows = store.db.prepare(`WITH visible AS (
    SELECT p.rowid AS position, p.png IS NULL AS missing,
      row_number() OVER (PARTITION BY p.card_id ORDER BY p.rowid DESC) AS by_card
    FROM design_card_proofs p
    WHERE p.project_id = ? AND p.workspace_id IS ? AND p.member_id IS ?
      AND (session_id IS NULL OR EXISTS (SELECT 1 FROM cards c
        WHERE c.project_id = p.project_id AND c.id = p.card_id AND c.archived_at IS NULL))
  ), recent AS (
    SELECT position, row_number() OVER (PARTITION BY missing ORDER BY position DESC) AS rank
    FROM visible WHERE missing = 0 OR by_card = 1
  )
    SELECT run_id AS sessionId, p.card_id AS cardId, p.card_title AS cardTitle,
      captured_at AS capturedAt, revision, source, png FROM design_card_proofs p
    JOIN recent ON p.rowid = recent.position
    WHERE recent.rank <= ? ORDER BY p.rowid DESC`).all(projectId, team?.workspaceId ?? null, team?.memberId ?? null, PER_SCOPE) as
    (Omit<DesignProof, 'image'> & { png: Buffer | null })[];
  return rows.map(({ png, ...proof }) => ({ ...proof, image: png ? 'data:image/png;base64,' + png.toString('base64') : null }));
}
