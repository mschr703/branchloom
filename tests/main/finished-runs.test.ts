import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { noticeSources } from '../../src/main/event-notice-source';
import { finishedRuns } from '../../src/main/finished-runs';
import { globalInboxItems } from '../../src/main/global-inbox';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { Card } from '../../src/shared/types';

const at = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
type Run = { card?: string; state?: string; exit?: number | null; from?: number; to?: number; files?: number | null; folder?: string | null; output?: string; notes?: object };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-finished-runs-'));
  onTestFinished(() => removeFolder(root));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path: root }), { columns, agents } = store.snapshot(project.id);
  const make = (title: string): Card => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title });
  const card = make('Gate');
  const run = (id: string, { card: cardId = card.id, state = 'exited', exit = 0, from = 1, to = 5, files = 2, folder = join(root, 'work'), output = '', notes }: Run = {}) => {
    store.db.prepare('INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at, ended_at, exit_code, output, worktree_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, project.id, cardId, agents[0]!.id, state, at(from), state === 'running' ? null : at(to), exit, output, folder);
    if (files !== null) store.db.prepare(`INSERT INTO session_run_git_result (session_id, git_scope, git_head, git_dirty, git_checked_at, files_json, file_count, truncated, preexisting_changes)
      VALUES (?, 'card-worktree', ?, 0, ?, '[]', ?, 0, 0)`).run(id, 'b'.repeat(40), at(to), files);
    if (notes) store.db.prepare('INSERT INTO run_handoffs (session_id, notes_json, received_at) VALUES (?, ?, ?)').run(id, JSON.stringify(notes), at(to));
  };
  const route = (state: string, step = 0) => {
    const steps = [{ id: 'work', columnId: columns[0]!.id, agentId: agents[0]!.id, requireApproval: false }, { id: 'look', columnId: columns[1]!.id, agentId: null, requireApproval: false }];
    const flow = store.createWorkflow({ projectId: project.id, name: 'Weg', cardIds: [card.id], steps });
    store.db.prepare('UPDATE workflows SET state = ?, current_step = ? WHERE id = ?').run(state, step, flow.id);
    store.db.prepare("INSERT INTO workflow_progress (workflow_id, step_index, card_id, state) VALUES (?, ?, ?, 'manual_wait')").run(flow.id, step, card.id);
    return flow;
  };
  return { store, project, columns, card, make, run, route, waits: () => finishedRuns(store.db).map(({ sessionId }) => sessionId),
    listed: () => globalInboxItems(store).items.map(({ id }) => id), shown: () => store.snapshot(project.id).finishedRuns };
}

it('names an own finished run once, in every project and on the project itself', () => {
  const f = fixture();
  f.run('run');
  expect(finishedRuns(f.store.db)).toEqual([{ sessionId: 'run', cardId: f.card.id, projectId: f.project.id, at: at(5) }]);
  expect(finishedRuns(f.store.db, 'another')).toEqual([]);
  expect(f.shown()).toEqual({ [f.card.id]: { sessionId: 'run', at: at(5) } });
  expect(globalInboxItems(f.store).items).toEqual([{ id: 'look:run', kind: 'look', category: 'review', projectId: f.project.id, projectName: 'Garden', sourceId: f.card.id,
    title: 'Gate', detail: 'Der Agent ist fertig. Sieh dir das Ergebnis an.', recordedAt: at(5) }]);
  // The event in the bell names the same thing, so the bell shows it once.
  expect(noticeSources(f.store, 'done', at(0), new Date(at(9)), new Set(), []).map(({ key, open }) => [key, open.id, open.sourceId])).toEqual([['done:run', 'look:run', f.card.id]]);
});

it('keeps an older result in the project and the global inbox after 200 newer runs that need no decision', () => {
  const f = fixture();
  f.run('waiting');
  f.store.db.transaction(() => {
    for (let i = 0; i < 201; i++) {
      const card = f.make('Later ' + i);
      f.run('later-' + i, { card: card.id, to: 8, files: null, notes: { bare: true } });
    }
  })();
  expect(f.waits()).toEqual(['waiting']);
  expect(f.shown()?.[f.card.id]?.sessionId).toBe('waiting');
  expect(f.listed()).toContain('look:waiting');
});

it('limits the visible results and breaks ties by session id after filtering', () => {
  const f = fixture();
  f.store.db.transaction(() => {
    for (let i = 0; i < 202; i++) {
      f.run('item-' + String(i).padStart(3, '0'), { card: f.make('Item ' + i).id, ...(i === 0 ? { files: null } : {}) });
    }
  })();
  const items = f.waits();
  expect(items).toHaveLength(200);
  expect(items[0]).toBe('item-001');
  expect(items[199]).toBe('item-200');
});

it('keeps to the run that did the work when an agent only read it afterwards', () => {
  const f = fixture();
  f.run('work');
  f.run('review', { from: 6, to: 7, files: 0 });
  f.store.db.prepare("INSERT INTO queue_review_launches (session_id, source_head, target_head) VALUES ('review', ?, ?)").run('b'.repeat(40), 'a'.repeat(40));
  expect(f.waits()).toEqual(['work']);
  f.run('correction', { from: 8, to: 9 });
  expect(f.waits()).toEqual(['correction']);
});

it('only counts the latest run of a card', () => {
  const f = fixture();
  f.run('first');
  f.run('second', { from: 6, to: 8 });
  expect(f.waits()).toEqual(['second']);
  f.run('third', { state: 'running', exit: null, from: 9, files: null });
  expect(f.waits()).toEqual([]);
});

it.each<[string, Run]>([
  ['failed', { state: 'failed', exit: 1 }], ['ended with an error', { exit: 2 }], ['was stopped', { state: 'stopped', exit: null }],
  ['worked in the project folder itself', { folder: null }], ['left no record of its files', { files: null }],
  ['changed only the game in Roblox Studio', { files: 0, output: 'Fertig.\n[Roblox Studio, „Garten“: 2 Skripte geändert.\nKopie davor: Ablage]\n' }],
])('leaves out a run that %s', (_case, change) => {
  const f = fixture();
  f.run('run', change);
  expect(f.waits()).toEqual([]);
  expect(f.shown()).toBeUndefined();
});

it.each<[string, Run]>([
  ['changed nothing', { files: 0 }],
  ['ended with a question', { files: null, notes: { new: 'Zaun gebaut.', use: '', checked: '', open: 'Question: Soll das Tor grün sein?' } }],
])('counts a run that %s, as the results do', (_case, change) => {
  const f = fixture();
  f.run('run', change);
  expect(f.waits()).toEqual(['run']);
});

it('lets go of a run once somebody decided about its work', () => {
  const f = fixture();
  f.run('run');
  const item = f.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at)
    VALUES (?, ?, 'r', 'main', 'a', 'b', 'c', 'queued', ?, ?)`).run(f.project.id, f.card.id, at(6), at(6)).lastInsertRowid;
  const state = (name: string, minute: number) => f.store.db.prepare('UPDATE integration_items SET state = ?, updated_at = ? WHERE id = ?').run(name, at(minute), item);
  for (const open of ['queued', 'ready', 'blocked']) { state(open, 6); expect(f.waits(), open).toEqual(['run']); }
  for (const done of ['integrating', 'integrated']) { state(done, 7); expect(f.waits(), done).toEqual([]); }
  // An older adoption says nothing about the work that came after it.
  f.run('again', { from: 8, to: 9 });
  expect(f.waits()).toEqual(['again']);
  f.store.db.prepare('UPDATE cards SET completed_at = ? WHERE id = ?').run(at(8), f.card.id);
  expect(f.waits()).toEqual(['again']);
  f.store.db.prepare('UPDATE cards SET completed_at = ? WHERE id = ?').run(at(9), f.card.id);
  expect(f.waits()).toEqual([]);
  f.store.db.prepare('UPDATE cards SET completed_at = NULL, archived_at = ? WHERE id = ?').run(at(9), f.card.id);
  expect(f.waits()).toEqual([]);
});

it('names the newest work first', () => {
  const f = fixture();
  for (const [id, to] of [['early', 5], ['late', 9], ['middle', 7]] as const) f.run(id, { card: f.make(id).id, to });
  expect(f.waits()).toEqual(['late', 'middle', 'early']);
});

it('leaves out a card that only describes something', () => {
  const f = fixture();
  f.run('run');
  f.store.db.prepare("INSERT INTO card_references (id, stamp, created_at) VALUES (?, 'mark', ?)").run(f.card.id, at(6));
  expect(f.waits()).toEqual([]);
});

it('waits for the same run to go on after the usage limit', () => {
  const f = fixture();
  f.run('run');
  f.store.db.prepare("INSERT INTO session_limit_waits (session_id, column_id, card_revision, reached_at, round) VALUES ('run', ?, 1, ?, 1)").run(f.columns[0]!.id, at(5));
  expect(f.waits()).toEqual([]);
  f.store.db.prepare('UPDATE session_limit_waits SET ended_at = ?').run(at(6));
  expect(f.waits()).toEqual(['run']);
});

it('lets a newer run of a member take over', () => {
  const f = fixture();
  f.run('run');
  f.store.db.pragma('foreign_keys = OFF');
  const member = (id: string, minute: number, state: string) => f.store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
    VALUES (?, 'team', ?, ?, 'member', 'device', ?, 0, ?, 'Gate', '', ?, ?, ?, ?)`).run(id, f.project.id, f.card.id, id, 'a'.repeat(40), state, at(minute), at(minute), at(minute));
  member('before', 0, 'succeeded');
  member('withdrawn', 6, 'cancelled');
  expect(f.waits()).toEqual(['run']);
  member('after', 7, 'succeeded');
  expect(f.waits()).toEqual([]);
});

it('does not take the first words of an agent without notes for a question', () => {
  const f = fixture();
  f.run('run', { files: null, notes: { new: 'Question: Soll das Tor grün sein?', use: '', checked: '', open: '', bare: true } });
  expect(f.waits()).toEqual([]);
});

it('stays quiet where something else already asks about the card', () => {
  const f = fixture();
  f.run('run');
  const flow = f.route('paused', 1);
  expect(f.listed()).toEqual([`look:${flow.id}`]);
  f.store.db.prepare("UPDATE workflows SET state = 'running' WHERE id = ?").run(flow.id);
  expect(f.waits()).toEqual([]);
  f.store.db.prepare("UPDATE workflows SET state = 'done' WHERE id = ?").run(flow.id);
  expect(f.waits()).toEqual(['run']);
  // A failed page check names the card itself.
  f.store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, final_url, started_at, ended_at, status, diagnostics_json, note)
    VALUES ('qa', ?, ?, 'http://127.0.0.1:5173/', NULL, ?, ?, 'failed', '[]', NULL)`).run(f.card.id, f.project.id, at(6), at(6));
  expect(f.listed()).toEqual(['qa:qa']);
  f.store.db.prepare('INSERT INTO qa_inbox_acknowledgements (project_id, report_id, acknowledged_at) VALUES (?, ?, ?)').run(f.project.id, 'qa', at(7));
  expect(f.listed()).toEqual(['look:run']);
  // A check that failed before this run says nothing about it.
  f.store.db.prepare('DELETE FROM qa_inbox_acknowledgements').run();
  f.store.db.prepare("UPDATE card_qa_reports SET ended_at = ? WHERE id = 'qa'").run(at(4));
  expect(f.waits()).toEqual(['run']);
});

it('leaves a card the queue set aside to the queue, until it was skipped for good', () => {
  const f = fixture();
  f.run('run');
  const flow = f.route('paused');
  const { columnId } = f.store.card(f.card.id);
  f.store.db.prepare("INSERT INTO queue_run_holds (workflow_id, reason, held_at, kind, column_id) VALUES (?, 'Der Test ist rot.', ?, 'check', ?)").run(flow.id, at(6), columnId);
  f.store.db.prepare("INSERT INTO queue_run_skips (workflow_id, reason, skipped_at) VALUES (?, 'Übersprungen', ?)").run(flow.id, at(6));
  expect(f.waits()).toEqual(['run']);
  f.store.db.prepare('INSERT INTO queue_runs (project_id, card_id, workflow_id) VALUES (?, ?, ?)').run(f.project.id, f.card.id, flow.id);
  expect(f.waits()).toEqual([]);
});

it('leaves a card to the manager as long as the manager misses something', () => {
  const f = fixture();
  f.run('run', { from: 58, to: 59 });
  f.store.db.prepare("INSERT INTO manager_watch_cards (card_id, evidence, check_json, checked_at, kept) VALUES (?, '', '{\"reason\":\"Der Zaun fehlt.\"}', ?, 'rounds')").run(f.card.id, at(59));
  expect(f.listed()).toEqual([`manager:${f.card.id}:${at(59)}`]);
  // The person moved the card, so the manager is quiet again. The work itself still waits.
  f.store.moveCard({ id: f.card.id, columnId: f.columns[1]!.id, position: 0 });
  expect(f.listed()).toEqual(['look:run']);
});

it('does not ask twice in a column that wants an approval', () => {
  const f = fixture();
  f.run('run', { from: 59, to: 59 });
  f.store.db.prepare("INSERT INTO phase_rules (column_id, ask_since, access, next, next_column_id, revision) VALUES (?, NULL, 'profile', 'approval', NULL, 1)").run(f.columns[0]!.id);
  f.store.db.prepare('UPDATE card_column_events SET recorded_at = ? WHERE card_id = ?').run(at(0), f.card.id);
  expect(f.listed()).toEqual([`card:${f.card.id}:run`]);
});
