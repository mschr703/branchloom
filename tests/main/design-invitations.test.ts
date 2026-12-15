import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { designInvitationsEnabled, dismissDesignInvitation, setDesignInvitationsEnabled } from '../../src/main/design-invitations';
import { globalInboxItems } from '../../src/main/global-inbox';
import { setProjectRunPause } from '../../src/main/project-pause';
import { acknowledgeQaInboxReport, reviewInboxItems } from '../../src/main/review-inbox';
import { StudioStore } from '../../src/main/store';
import { VisualCheckService } from '../../src/main/visual-check-service';
import * as visualStorage from '../../src/main/visual-check-storage';

let store: StudioStore;
let directory: string | undefined;
const stamp = '2026-01-01T10:00:00.000Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const projectId = 'demo';
afterEach(() => {
  vi.restoreAllMocks();
  if (store?.db.open) store.close();
  if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  directory = undefined;
});

function fixture(file = ':memory:') {
  store = new StudioStore(file);
  for (const id of [projectId, 'other']) {
    store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run(id, id, id, stamp);
    store.db.prepare("INSERT INTO columns (id, project_id, name, position) VALUES (?, ?, 'Review', 0)").run(id, id);
  }
  const task = (id = projectId) => store.createCard({ projectId: id, columnId: id, title: 'Synthetic interface' }).id;
  const cardId = task();
  const enable = (enabled = true, id = projectId) => setDesignInvitationsEnabled(store, { projectId: id, enabled });
  const capture = (reportId: string, opt: {
    owner?: string; width?: number; image?: Buffer | null; route?: string; status?: string;
  } = {}) => {
    const owner = opt.owner ?? cardId;
    store.db.prepare(`INSERT INTO card_qa_reports
      (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json, page_check,
        viewport_width, viewport_height, content_revision, screenshot_png)
      SELECT ?, id, project_id, ?, ?, ?, ?, '[]', 'complete', ?, 844, content_revision, ?
      FROM cards WHERE id = ?`).run(reportId, 'http://localhost/private/' + (opt.route ?? 'a'), stamp, stamp,
        opt.status ?? 'passed', opt.width ?? 390, opt.image === undefined ? png : opt.image, owner);
    return { cardId: owner, reportId };
  };
  const reminders = (id = projectId) => reviewInboxItems(store, { projectId: id }).items.filter(item => item.kind === 'design');
  const ids = () => reminders().map(item => item.id);
  return { cardId, task, enable, capture, reminders, ids };
}

it('is off by default, checkpoints only on activation and exposes bounded metadata in both inboxes', () => {
  const f = fixture();
  f.capture('before', { route: 'previous', width: 800 });
  expect(designInvitationsEnabled(store, projectId)).toBe(false);
  expect(f.ids()).toEqual([]);
  expect(() => f.enable('true' as unknown as boolean)).toThrow();
  expect(() => f.enable(true, 'missing')).toThrow();
  f.enable();
  expect(f.ids()).toEqual([]);
  f.capture('other-project', { owner: f.task('other') });
  f.capture('fresh');
  f.enable();
  const writes = () => store.db.prepare('SELECT total_changes()').pluck().get();
  const before = writes();
  expect(f.reminders()).toEqual([expect.objectContaining({ id: 'fresh', projectId, sourceId: f.cardId, location: 'Aufnahme · 390 × 844 px' })]);
  expect(f.reminders('other')).toEqual([]);
  const all = globalInboxItems(store, { category: 'review', query: 'DESIGN' });
  expect(all.items).toEqual([expect.objectContaining({ id: 'design:fresh', kind: 'design', projectId, sourceId: f.cardId })]);
  expect(globalInboxItems(store, { category: 'approval' }).items).toEqual([]);
  expect(JSON.stringify([...all.items, ...f.reminders()])).not.toMatch(/localhost|private|png|base64|iVBOR/i);
  expect(writes()).toBe(before);
  for (const table of ['sessions', 'visual_check_attempts', 'visual_check_results', 'workflow_step_approvals'])
    expect(store.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(0);
  expect(f.enable(false)).toBe(false);
  f.capture('while-off', { width: 700 });
  f.enable();
  expect(f.ids()).toEqual([]);
  f.capture('newest', { width: 1024 });
  expect(f.ids()).toEqual(['newest']);
});

it('keeps preferences and dismissal across restart, including after QA rowid reuse', () => {
  directory = mkdtempSync(join(tmpdir(), 'branchloom-invites-'));
  const file = join(directory, 'studio.sqlite');
  const f = fixture(file);
  f.capture('old');
  f.enable();
  store.db.prepare('DELETE FROM card_qa_reports WHERE id = ?').run('old');
  const current = f.capture('new');
  store.close();
  store = new StudioStore(file);
  expect(f.ids()).toEqual(['new']);
  dismissDesignInvitation(store, { projectId, ...current });
  store.close();
  store = new StudioStore(file);
  expect(designInvitationsEnabled(store, projectId)).toBe(true);
  expect(f.ids()).toEqual([]);
  f.capture('unchanged');
  expect(f.ids()).toEqual([]);
  f.capture('changed', { image: Buffer.from('different pixels') });
  expect(f.ids()).toEqual(['changed']);
  store.db.prepare('UPDATE card_qa_reports SET screenshot_png = NULL').run();
  expect(f.ids()).toEqual([]);
  store.db.prepare('DELETE FROM card_qa_reports').run();
  expect(store.db.prepare('SELECT count(*) FROM design_invitation_dismissals').pluck().get()).toBe(0);
});

it('reuses image digests across inbox reads and discards them after local and external replacements', () => {
  directory = mkdtempSync(join(tmpdir(), 'branchloom-invites-'));
  const file = join(directory, 'studio.sqlite');
  const f = fixture(file);
  const hash = vi.spyOn(visualStorage, 'visualSourceKey');
  f.enable();
  const source = f.capture('current', { image: Buffer.from('one') });
  expect(f.ids()).toEqual(['current']);
  expect(globalInboxItems(store).items).toHaveLength(1);
  dismissDesignInvitation(store, { ...source, projectId });
  expect(f.ids()).toEqual([]);
  expect(hash).toHaveBeenCalledOnce();
  store.db.prepare('UPDATE card_qa_reports SET screenshot_png = ?').run(Buffer.from('two'));
  expect(f.ids()).toEqual(['current']);
  expect(hash).toHaveBeenCalledTimes(2);
  const other = new StudioStore(file);
  try { other.db.prepare('UPDATE card_qa_reports SET screenshot_png = ?').run(Buffer.from('one')); }
  finally { other.close(); }
  expect(f.ids()).toEqual([]);
  expect(hash).toHaveBeenCalledTimes(3);
});

it('keeps QA failure acknowledgements and invitation dismissal independent for the very same report', () => {
  const f = fixture();
  f.enable();
  const source = f.capture('failed', { status: 'failed' });
  expect(globalInboxItems(store).items.map(i => i.id).sort()).toEqual(['design:failed', 'qa:failed']);
  expect(() => dismissDesignInvitation(store, { ...source, projectId: 'other' })).toThrow();
  expect(() => dismissDesignInvitation(store, { ...source, projectId, cardId: f.task() })).toThrow();
  dismissDesignInvitation(store, { projectId, ...source });
  expect(globalInboxItems(store).items.map(i => i.id)).toEqual(['qa:failed']);
  acknowledgeQaInboxReport(store, { projectId, reportId: source.reportId });
  const next = f.capture('failed-again', { status: 'failed', width: 1024 });
  acknowledgeQaInboxReport(store, { projectId, reportId: next.reportId });
  expect(globalInboxItems(store).items.map(i => i.id)).toEqual(['design:failed-again']);
  expect(store.db.prepare("SELECT count(*) FROM card_qa_reports WHERE status = 'failed'").pluck().get()).toBe(2);
});

it('shows only current revisions and retained images, including the latest failed capture per route and viewport', () => {
  const f = fixture();
  f.enable();
  const old = f.capture('old');
  f.capture('newer', { status: 'failed', image: Buffer.from('new') });
  expect(() => dismissDesignInvitation(store, { ...old, projectId })).toThrow();
  f.capture('duplicate', { route: 'b', image: Buffer.from('new') });
  f.capture('wide', { width: 800, image: Buffer.from('new') });
  f.capture('empty', { route: 'c', image: Buffer.alloc(0) });
  f.capture('large', { route: 'd', image: Buffer.alloc(1_000_001) });
  f.capture('missing-version', { route: 'e' });
  store.db.prepare("UPDATE card_qa_reports SET content_revision = NULL WHERE id = 'missing-version'").run();
  expect(f.ids().sort()).toEqual(['duplicate', 'wide']);
  f.capture('latest-without-image', { width: 800, image: null });
  expect(f.ids()).toEqual(['duplicate']);
  setProjectRunPause(store, { projectId, paused: true });
  expect(f.ids()).toEqual([]);
  setProjectRunPause(store, { projectId, paused: false });
  store.updateCard({ id: f.cardId, title: 'Revised' });
  expect(f.ids()).toEqual([]);
  f.capture('revised');
  expect(f.ids()).toEqual(['revised']);
  store.setCardArchived({ id: f.cardId, archived: true });
  expect(f.ids()).toEqual([]);
});

it('spends zero attempts when listing, suppresses active and reviewed sources, and respects the rolling budget', async () => {
  const f = fixture();
  const run = vi.fn(async () => ({ observation: 'Ein kurzer Hinweis.', question: null }));
  const checks = new VisualCheckService(store, run);
  f.enable();
  const source = f.capture('first');
  expect(f.ids()).toEqual(['first']);
  expect(run).not.toHaveBeenCalled();
  const profile = checks.preview(source).reviewers[0]!;
  const review = checks.start({ ...source, confirmed: true, reviewerId: profile.id, approval: profile.approval });
  expect(f.ids()).toEqual([]);
  await review;
  f.capture('identical');
  expect(f.ids()).toEqual([]);
  f.capture('different', { width: 1200 });
  expect(f.ids()).toEqual(['different']);
  const record = store.db.prepare('INSERT INTO visual_check_attempts VALUES (?, ?, ?)');
  record.run('second', projectId, Date.now());
  record.run('third', projectId, Date.now());
  expect(f.ids()).toEqual([]);
  store.db.prepare("UPDATE visual_check_attempts SET started_at = 0 WHERE id = 'second'").run();
  expect(f.ids()).toEqual(['different']);
  expect(run).toHaveBeenCalledOnce();
});
