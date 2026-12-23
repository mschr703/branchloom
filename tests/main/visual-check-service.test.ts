import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { visualCheckErrors } from '../../src/shared/card-checks';
import { cardProofReview } from '../../src/main/card-proof-review';
import { setProjectRunPause } from '../../src/main/project-pause';
import { linkSessionQa } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { VisualCheckService } from '../../src/main/visual-check-service';
import type { runVisualReview } from '../../src/main/visual-review-cli';
import type { StartVisualCheck, VisualCheckSource } from '../../src/shared/card-checks';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const answer = { observation: 'Der Abstand am rechten Rand ist knapp.', question: 'Bleibt die Beschriftung lesbar?' };
const stamp = '2026-01-01T10:00:00.000Z';
let store: StudioStore;
let temp: string | undefined;
afterEach(() => {
  if (store?.db.open) store.close();
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

function fixture(file = ':memory:') {
  store = new StudioStore(file);
  for (const id of ['demo', 'other']) {
    store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run(id, id, id, stamp);
    store.db.prepare("INSERT INTO columns (id, project_id, name, position) VALUES (?, ?, 'Review', 0)").run(id, id);
  }
  const task = (projectId = 'demo') => store.createCard({ projectId, columnId: projectId, title: 'Private synthetic title' }).id;
  const cardId = task();
  const agent = store.saveAgent({ name: 'Reviewer', kind: 'codex', command: 'codex', args: [], enabled: true, model: 'test-model' });
  const alternate = store.agents().find(a => a.kind === 'codex' && a.id !== agent.id)!;
  const clock = { now: Date.parse(stamp) };
  const run = vi.fn<typeof runVisualReview>().mockResolvedValue(answer);
  const service = new VisualCheckService(store, run, () => clock.now);
  const capture = (reportId: string, owner = cardId, width = 390) => {
    const time = new Date().toISOString();
    store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, started_at, ended_at, status,
      diagnostics_json, page_check, viewport_width, viewport_height, content_revision, screenshot_png)
      SELECT ?, id, project_id, 'http://localhost/private', ?, ?, 'failed', '[]', 'complete', ?, 844, content_revision, ?
      FROM cards WHERE id = ?`).run(reportId, time, time, width, png, owner);
    return { cardId: owner, reportId };
  };
  const source = capture('first');
  const request = (target: VisualCheckSource = source, reviewerId = agent.id): StartVisualCheck => ({
    ...target, reviewerId, confirmed: true, approval: service.preview(target).reviewers.find(r => r.id === reviewerId)!.approval,
  });
  return { service, run, clock, source, task, capture, request, agent, alternate };
}

it('requires explicit confirmation bound to the displayed report, pixels and selected profile before charging', async () => {
  const { service, source, request, run, agent, alternate, task, capture } = fixture();
  const input = request();
  expect(service.preview(source)).toMatchObject({ stale: false, paused: false, image: 'data:image/png;base64,' + png.toString('base64'),
    width: 390, height: 844, attempts: 0, limit: 3, result: null });
  const foreign = capture('other', task());
  for (const change of [{ confirmed: false }, { confirmed: 'true' }, { approval: '' }, { reviewerId: alternate.id },
    { reportId: foreign.reportId }, foreign]) {
    await expect(service.start({ ...input, ...change } as StartVisualCheck)).rejects.toThrow();
  }
  store.saveAgent({ ...agent, model: 'other-model' });
  await expect(service.start(input)).rejects.toThrow();
  const updated = request();
  store.db.prepare('UPDATE card_qa_reports SET screenshot_png = ? WHERE id = ?').run(Buffer.from('different'), source.reportId);
  await expect(service.start(updated)).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
  expect(service.preview(source).attempts).toBe(0);
});

it('rejects paused, superseded, unversioned, revised, archived and removed sources', async () => {
  const { service, source, request, run, capture } = fixture();
  const input = request();
  setProjectRunPause(store, { projectId: 'demo', paused: true });
  expect(service.preview(source).paused).toBe(true);
  await expect(service.start(input)).rejects.toThrow();
  setProjectRunPause(store, { projectId: 'demo', paused: false });
  capture('wide', source.cardId, 1280);
  expect(service.preview(source).stale).toBe(false);
  const latest = capture('new');
  expect(service.preview(source).stale).toBe(true);
  await expect(service.start(input)).rejects.toThrow();
  store.db.prepare('UPDATE card_qa_reports SET content_revision = NULL WHERE id = ?').run(latest.reportId);
  await expect(service.start(request(latest))).rejects.toThrow();
  const revised = capture('revised');
  store.updateCard({ id: source.cardId, title: 'Changed' });
  await expect(service.start(request(revised))).rejects.toThrow();
  const saved = request(capture('archived'));
  store.setCardArchived({ id: source.cardId, archived: true });
  await expect(service.start(saved)).rejects.toThrow();
  store.setCardArchived({ id: source.cardId, archived: false });
  store.db.prepare('UPDATE card_qa_reports SET screenshot_png = NULL').run();
  expect(() => service.preview(saved)).toThrow();
  await expect(service.start(saved)).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
});

it('sends only the chosen capture and profile, preserves failed QA and never approves a workflow', async () => {
  const { service, source, request, run, agent } = fixture();
  const flow = store.createWorkflow({ projectId: 'demo', cardIds: [source.cardId], name: 'Synthetic',
    steps: [{ id: 'one', columnId: 'demo', agentId: agent.id, requireApproval: true }] });
  const before = cardProofReview(store, source.cardId);
  expect(before.state).toBe('failed');
  const reviewed = await service.start({ ...request(), language: 'fr' });
  expect(run).toHaveBeenCalledExactlyOnceWith({ agent, png, width: 390, height: 844, signal: expect.any(AbortSignal), language: 'fr' });
  expect(reviewed).toMatchObject({ attempts: 1, result: { ...answer, reviewerId: agent.id, reviewerName: agent.name,
    model: agent.model, finishedAt: stamp } });
  expect(cardProofReview(store, source.cardId)).toEqual(before);
  expect(store.workflow(flow.id)).toEqual(flow);
  for (const table of ['workflow_step_approvals', 'workflow_progress', 'integration_reviews', 'sessions', 'card_acceptance_evidence'])
    expect(store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
});

it('reuses one saved opinion for identical recaptures but isolates cards, revisions and viewports', async () => {
  const { service, source, request, run, alternate, task, capture } = fixture();
  const input = request();
  const first = await service.start(input);
  const copy = capture('copy');
  await expect(service.start({ ...input, ...copy })).rejects.toThrow();
  const again = await service.start(request(copy, alternate.id));
  expect(again.result).toEqual(first.result);
  expect(again.attempts).toBe(1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(service.preview(capture('other', task())).result).toBeNull();
  expect(service.preview(capture('wide', source.cardId, 1280)).result).toBeNull();
  store.updateCard({ id: source.cardId, description: 'Revised' });
  expect(service.preview(capture('revised')).result).toBeNull();
});

it('charges failed and stopped attempts across restart, enforces a rolling project budget and redacts errors', async () => {
  temp = mkdtempSync(join(tmpdir(), 'branchloom-visual-check-'));
  const file = join(temp, 'studio.sqlite');
  const { service, run, clock, source, request, task, capture } = fixture(file);
  const input = request();
  const other = request(capture('other', task('other')));
  run.mockRejectedValueOnce(new Error('synthetic-private-log'))
    .mockResolvedValueOnce({ ...answer, observation: 'sk-' + 'x'.repeat(28) });
  for (let i = 0; i < 2; i++) await expect(service.start(input)).rejects.toThrow(
    new Error('Kein verwertbares Designurteil. Prüfe Codex-Anmeldung, Bildunterstützung und Profil.'));
  const third = service.start(input);
  service.stop(source);
  await expect(third).rejects.toThrow('gestoppt');
  expect(service.preview(source)).toMatchObject({ attempts: 3, result: null });
  store.close();
  store = new StudioStore(file);
  const restarted = new VisualCheckService(store, run, () => clock.now);
  clock.now += 86_400_000 - 1;
  await expect(restarted.start(input)).rejects.toThrow('24 Stunden');
  expect(run).toHaveBeenCalledTimes(3);
  await expect(restarted.start(other)).resolves.toMatchObject({ attempts: 1, result: answer });
  clock.now++;
  await expect(restarted.start(input)).resolves.toMatchObject({ attempts: 1, result: answer });
  expect(restarted.preview(other).attempts).toBe(1);
  store.close();
  store = new StudioStore(file);
  const reopened = new VisualCheckService(store, run, () => clock.now);
  await expect(reopened.start(input)).resolves.toMatchObject({ attempts: 1, result: answer });
  expect(run).toHaveBeenCalledTimes(5);
});

it('prevents duplicate starts for one capture across separate stores while the project still has budget', async () => {
  temp = mkdtempSync(join(tmpdir(), 'branchloom-visual-shared-'));
  const file = join(temp, 'studio.sqlite');
  const { service, run, clock, source, request } = fixture(file);
  const secondStore = new StudioStore(file);
  try {
    const competing = new VisualCheckService(secondStore, run, () => clock.now);
    const input = request();
    expect(competing.preview(source)).toMatchObject({ attempts: 0, limit: 3, result: null });
    const first = service.start(input);
    const second = competing.start(input);
    await Promise.all([expect(first).resolves.toMatchObject({ result: answer }), expect(second).rejects.toThrow()]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(competing.preview(source)).toMatchObject({ attempts: 1, result: answer });
  } finally { secondStore.close(); }
});

it('reserves the final project slot before another service can spend it on a different card', async () => {
  const { service, run, clock, source, request, task, capture } = fixture();
  const input = request();
  const other = request(capture('next', task()));
  const competing = new VisualCheckService(store, run, () => clock.now);
  run.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error());
  for (let i = 0; i < 2; i++) await expect(service.start(input)).rejects.toThrow();
  const last = service.start(input);
  expect(competing.preview(source).attempts).toBe(3);
  const extra = competing.start(other);
  await Promise.all([expect(last).resolves.toMatchObject({ result: answer }), expect(extra).rejects.toThrow()]);
  await expect(competing.start(other)).rejects.toThrow('24 Stunden');
  expect(run).toHaveBeenCalledTimes(3);
  expect(competing.preview(other).result).toBeNull();
});

it.each(Object.values(visualCheckErrors))('keeps safe CLI diagnostics after an interrupted profile change: %s', async message => {
  const { service, run, source, request, agent } = fixture();
  expect(service.preview(source).reviewers).toContainEqual(expect.objectContaining({
    id: agent.id, name: agent.name, model: agent.model,
  }));
  run.mockRejectedValueOnce(new Error(message));
  const pending = service.start(request());
  const { signal } = run.mock.calls[0]![0];
  service.cancelReviewer('other');
  expect(signal.aborted).toBe(false);
  service.cancelReviewer(agent.id);
  expect(signal.aborted).toBe(true);
  await expect(pending).rejects.toThrow(new Error(message));
  expect(service.preview(source).result).toBeNull();
});

it.each(['stop', 'cancelProject', 'dispose'] as const)('rejects concurrent work and ignores a late answer after %s', async mode => {
  const { service, source, request, run } = fixture();
  const input = request();
  const pending = service.start(input);
  const parallel = service.start(input);
  const { signal } = run.mock.calls[0]![0];
  service.stop({ ...source, reportId: 'wrong' });
  service.cancelProject('other');
  expect(signal.aborted).toBe(false);
  if (mode === 'stop') service.stop(source);
  else if (mode === 'cancelProject') service.cancelProject('demo');
  else service.dispose();
  expect(signal.aborted).toBe(true);
  await Promise.all([expect(parallel).rejects.toThrow('bereits'), expect(pending).rejects.toThrow('gestoppt')]);
  expect(service.preview(source)).toMatchObject({ attempts: 1, result: null });
  expect(run).toHaveBeenCalledTimes(1);
});

it('rechecks the profile, source and pause before persisting a pending answer', async () => {
  const { service, source, request, agent, capture } = fixture();
  const changed = service.start(request());
  store.saveAgent({ ...agent, model: 'changed' });
  await expect(changed).rejects.toThrow('geändert');
  const replaced = service.start(request());
  const next = capture('next');
  await expect(replaced).rejects.toThrow('geändert');
  const paused = service.start(request(next));
  setProjectRunPause(store, { projectId: 'demo', paused: true });
  await expect(paused).rejects.toThrow();
  expect(service.preview(source)).toMatchObject({ attempts: 3, result: null });
  expect(service.preview(next).result).toBeNull();
});

it('reports an author only when all linked sessions identify one agent on this card', () => {
  const { service, source, agent, alternate, capture } = fixture();
  const session = (agentId: string) => {
    const run = store.createSession({ cardId: source.cardId, agentId });
    return store.finishSession(run.id, 'exited', 0).id;
  };
  const sessions = [session(agent.id), session(agent.id), session(alternate.id)];
  const target = capture('linked');
  expect(service.preview(target).linkedAgentId).toBeNull();
  for (const [index, sessionId] of sessions.entries()) {
    linkSessionQa(store, { projectId: 'demo', sessionId, reportId: target.reportId });
    expect(service.preview(target).linkedAgentId).toBe(index === 2 ? null : agent.id);
  }
});
