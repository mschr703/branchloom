import { afterEach, expect, it, vi } from 'vitest';
import { createCardCriterion, linkCardCriterionEvidence, updateCardCriterion } from '../../src/main/card-acceptance';
import { cardProofReview } from '../../src/main/card-proof-review';
import { cardFingerprint } from '../../src/main/integration-queue';
import { StudioStore } from '../../src/main/store';

const stamp = '2026-01-01T00:00:00.000Z';
const privateText = 'synthetic-private-marker';
let store: StudioStore;
afterEach(() => { store?.close(); vi.useRealTimers(); });

function fixture() {
  store = new StudioStore(':memory:');
  const db = store.db;
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run('demo', 'Demo', 'demo', stamp);
  db.prepare("INSERT INTO columns (id, project_id, name, position) VALUES ('todo', 'demo', 'To do', 0)").run();
  const task = () => store.createCard({ projectId: 'demo', columnId: 'todo', title: privateText }).id;
  const cardId = task();
  const check = () => {
    const result = cardProofReview(store, cardId);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-private-marker|localhost|https?:|\.tsx/);
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    if (result.state !== 'documented') expect(result.question).toMatch(/\?$/);
    return result;
  };
  const criterion = () => createCardCriterion(store, { cardId, text: privateText }).at(-1)!.id;
  const link = (criterionId: string, sourceId: string, kind: 'qa' | 'review' = 'qa') =>
    linkCardCriterionEvidence(store, { cardId, criterionId, kind, sourceId, note: privateText });
  const qa = (id: string, status = 'passed', pageCheck = 'complete', width = 390, owner = cardId) =>
    db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, started_at, ended_at, status,
      diagnostics_json, page_check, viewport_width, viewport_height, content_revision)
      SELECT ?, id, project_id, ?, ?, ?, ?, '[]', ?, ?, 844, content_revision FROM cards WHERE id = ?`)
      .run(id, `http://localhost/${privateText}`, stamp, stamp, status, pageCheck, width, owner);
  return { db, task, cardId, check, criterion, link, qa };
}

it('asks for an observable result, then distinguishes a review comment from an actual linked check', () => {
  const { db, cardId, check, criterion, qa, link } = fixture();
  expect(check()).toMatchObject({ state: 'missing', observation: expect.stringContaining('Abnahmekriterien') });
  const id = criterion();
  db.prepare(`INSERT INTO review_comments (id, card_id, fingerprint, file_path, side, line, body, created_at)
    VALUES ('comment', ?, 'demo', 'private.tsx', 'new', 1, ?, ?)`).run(cardId, privateText, stamp);
  link(id, 'comment', 'review');
  qa('report');
  expect(check()).toMatchObject({ state: 'missing', observation: expect.stringContaining('Review-Kommentar') });
  link(id, 'report');
  expect(check()).toMatchObject({ state: 'documented', question: null });
  db.prepare("DELETE FROM card_qa_reports WHERE id = 'report'").run();
  expect(check().state).toBe('missing');
});

it('requires a current report for each criterion and invalidates earlier card or criterion revisions', () => {
  const { db, cardId, check, criterion, qa, link } = fixture();
  const first = criterion(), second = criterion();
  qa('a');
  link(first, 'a');
  expect(check().question).toContain('Kriterium 2');
  link(second, 'a');
  const recorded = check();
  expect(recorded.state).toBe('documented');
  store.updateCard({ id: cardId, description: 'Revised' });
  expect(check().state).toBe('stale');
  qa('b');
  link(first, 'b');
  link(second, 'b');
  expect(check().state).toBe('documented');
  expect(check().fingerprint).not.toBe(recorded.fingerprint);
  updateCardCriterion(store, { cardId, criterionId: first, text: 'Changed criterion' });
  expect(check().state).toBe('stale');
  db.prepare('UPDATE card_qa_reports SET content_revision = NULL').run();
  expect(check().state).toBe('stale');
});

it('keeps failures visible across viewports until superseded and rejects incomplete checks', () => {
  const { db, check, criterion, qa, link } = fixture();
  const id = criterion();
  qa('failure', 'failed');
  link(id, 'failure');
  qa('wide', 'passed', 'complete', 1280);
  link(id, 'wide');
  expect(check().state).toBe('failed');
  qa('retry', 'error', 'not-run');
  expect(check().state).toBe('missing');
  qa('partial', 'passed', 'partial');
  expect(check().state).toBe('missing');
  qa('fixed');
  expect(check().state).toBe('documented');
  qa('regression', 'failed');
  expect(check().state).toBe('failed');
  qa('again');
  expect(check().state).toBe('documented');
  db.prepare("UPDATE card_qa_reports SET diagnostics_json = ? WHERE id = 'again'").run(privateText);
  expect(check().state).toBe('missing');
});

it('reads without writes, clock drift or evidence from another card', () => {
  const { db, task, check, criterion, qa, link } = fixture();
  const id = criterion();
  qa('own');
  link(id, 'own');
  const original = check();
  const other = task();
  qa('foreign', 'failed', 'complete', 390, other);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2040-01-01'));
  db.pragma('query_only = ON');
  expect(check()).toEqual(original);
  db.pragma('query_only = OFF');
  db.prepare("UPDATE card_acceptance_evidence SET source_id = 'foreign'").run();
  expect(check().state).toBe('missing');
  expect(() => cardProofReview(store, 'absent')).toThrow('Karte nicht gefunden');
});

it('uses only the latest local integration attempt and never substitutes it for criterion evidence', () => {
  const { db, cardId, check, criterion, qa, link } = fixture();
  const id = criterion();
  db.prepare("INSERT INTO integration_test_config VALUES ('demo', 'test')").run();
  db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head,
    target_head, card_fingerprint, state, created_at, updated_at)
    VALUES ('demo', ?, 'demo', 'main', ?, ?, ?, 'ready', ?, ?)`)
    .run(cardId, 'a'.repeat(40), 'b'.repeat(40), cardFingerprint(store, cardId), stamp, stamp);
  const attempt = (state: string, code: number | null) => db.prepare(`INSERT INTO integration_test_runs
    (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash, state,
      exit_code, output_tail, started_at, ended_at)
    SELECT id, card_id, source_head, target_head, card_fingerprint, 'test', ?, ?, ?, ?, ?, ? FROM integration_items`)
    .run('c'.repeat(64), state, code, privateText, stamp, stamp);
  attempt('passed', 0);
  expect(check().state).toBe('missing');
  qa('a');
  link(id, 'a');
  expect(check().state).toBe('documented');
  attempt('failed', 1);
  expect(check().state).toBe('failed');
  attempt('interrupted', null);
  expect(check().state).toBe('missing');
  attempt('passed', 0);
  expect(check().state).toBe('documented');
  db.prepare('UPDATE integration_test_runs SET ended_at = NULL WHERE id = (SELECT max(id) FROM integration_test_runs)').run();
  expect(check().state).toBe('missing');
  attempt('passed', 0);
  db.prepare("UPDATE integration_items SET source_head = 'changed'").run();
  expect(check().state).toBe('stale');
});
