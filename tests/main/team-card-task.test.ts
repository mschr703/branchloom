import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { createCardCriterion, cardCriteria, updateCardCriterion } from '../../src/main/card-acceptance';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { decideDesignGuide } from '../../src/main/design-guide';
import { confirmTaskRevision } from '../../src/main/task-revisions';
import { teamCardTask } from '../../src/main/team-card-task';
import { listTeamCardRunEvents, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { checkedCardTask } from '../../src/shared/team-card-task';
import { teamCardFixture } from './team-card-fixture';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A card that says everything a card can say, read by devices over real requests. */
async function fixture() {
  const f = await teamCardFixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const path = f.store.project(f.projectId).path;
  git(path, 'init', '-q', '-b', 'main');
  git(path, 'commit', '-q', '--allow-empty', '-m', 'Start');
  const columnId = f.store.snapshot(f.projectId).columns[1]!.id;
  const parent = f.store.createCard({ projectId: f.projectId, columnId, title: 'Getränkeautomat bauen', description: '' });
  const input = { cardId: parent.id, columnId, items: [{ title: 'Preis anzeigen', description: 'Der Automat zeigt den Preis.', dependsOnIndex: null },
    { title: 'Münzen einwerfen', description: '', dependsOnIndex: null }] };
  createCardSplit(f.store, { ...input, token: previewCardSplit(f.store, input).token, confirm: true });
  const card = f.store.snapshot(f.projectId).cards.find(item => item.title === 'Preis anzeigen')!;
  f.store.updateCard({ id: card.id, planningArea: 'Shop', labels: ['Oberfläche'], nextStep: 'Farbe prüfen', plannedDueDate: '2026-12-30' });
  createCardCriterion(f.store, { cardId: card.id, text: 'Neben jedem Getränk steht der Preis.' });
  createCardCriterion(f.store, { cardId: card.id, text: 'Bei zu wenig Münzen ist er rot.' });
  const scope = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id, cardId: card.id });
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(card.id) as number;
  const deviceId = randomUUID();
  const reserve = () => f.client(f.editor).reserveMemberRun({ ...scope(f.editor), deviceId, expectedRevision: revision(), mutationId: randomUUID(), coordinationVersion: 1 });
  const act = (runId: string) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId, deviceId });
  const brief = (who: typeof f.editor) => f.client(who).cardBrief({ ...scope(who), expectedRevision: revision(), withTask: true });
  return { ...f, get store() { return f.store; }, cardId: card.id, scopeOf: scope, revision, reserve, act, brief };
}

const task = { area: 'Shop', labels: ['Oberfläche'], nextStep: 'Farbe prüfen',
  criteria: ['Neben jedem Getränk steht der Preis.', 'Bei zu wenig Münzen ist er rot.'],
  larger: { title: 'Getränkeautomat bauen', parts: ['Münzen einwerfen'] }, reasons: [], design: '', previous: null, predecessors: [] };

it('hands the device everything the card says about its task, before the start and with it', async () => {
  const f = await fixture();
  expect((await f.brief(f.editor))?.task).toEqual({ title: 'Preis anzeigen', ...task });
  const { run } = await f.reserve();
  expect(run.task).toEqual(task);
  const claimed = await f.client(f.editor).claimMemberRun(f.act(run.id));
  expect(claimed.claimed).toBe(true);
  expect(claimed.run.task).toEqual(task);
});

it('keeps the task away from everybody who may not start agents', async () => {
  const f = await fixture();
  await expect(f.brief(f.viewer)).rejects.toThrow('not permitted');
  const { run } = await f.reserve();
  await f.client(f.editor).claimMemberRun(f.act(run.id));
  const reported = await f.client(f.editor).reportMemberRun({ ...f.act(run.id), state: 'running' });
  const shown = async () => {
    const client = f.client(f.viewer), { cardId, ...project } = f.scopeOf(f.viewer);
    return JSON.stringify([await client.board(project), await client.memberRunForCard({ ...project, cardId }), reported,
      listTeamCardRunEvents(f.store.db, f.viewer.credential, f.projectId, cardId, 0)]);
  };
  expect(await shown()).toContain(run.id);
  for (const secret of task.criteria) expect(await shown()).not.toContain(secret);
  await f.client(f.editor).reportMemberRun({ ...f.act(run.id), state: 'succeeded', exitCode: 0, changedPaths: [] });
  for (const secret of task.criteria) expect(await shown()).not.toContain(secret);
});

it('starts nothing when the task changed after the reservation, and frees the card', async () => {
  const f = await fixture();
  const { run } = await f.reserve();
  // The app itself keeps a reserved card as it is. Only the criteria have a way of their own.
  updateCardCriterion(f.store, { cardId: f.cardId, criterionId: cardCriteria(f.store, f.cardId)[0]!.id, text: 'Der Preis steht darunter.' });
  await expect(f.client(f.editor).claimMemberRun(f.act(run.id))).rejects.toThrow('Reload');
  await f.client(f.editor).cancelMemberRun(f.act(run.id));
  const again = await f.reserve();
  expect(again.run.task?.criteria[0]).toBe('Der Preis steht darunter.');
  expect((await f.client(f.editor).claimMemberRun(f.act(again.run.id))).claimed).toBe(true);
});

it('refuses a start with credentials in a criterion and withholds the task from the preview', async () => {
  const f = await fixture();
  createCardCriterion(f.store, { cardId: f.cardId, text: 'Anmeldung mit ghp_' + 'a1B2'.repeat(9) });
  await expect(f.reserve()).rejects.toThrow();
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(0);
  const brief = await f.brief(f.editor);
  expect(brief).toMatchObject({ description: 'Der Automat zeigt den Preis.', task: null });
  expect(JSON.stringify(brief)).not.toContain('ghp_');
});

it('names the reason of a change only to a device that continues earlier work', async () => {
  const f = await fixture();
  const change = (title: string, reason: string) => confirmTaskRevision(f.store, { projectId: f.projectId, cardId: f.cardId,
    expectedContentRevision: f.revision(), title, description: 'Der Automat zeigt den Preis.', reason });
  change('Preis zeigen', 'Kürzerer Titel.');
  // Nobody has worked on the card yet, so there is nothing to compare with.
  expect(teamCardTask(f.store, f.cardId, false).reasons).toEqual([]);
  const finish = async (state: 'succeeded' | 'failed') => {
    const { run } = await f.reserve();
    await f.client(f.editor).claimMemberRun(f.act(run.id));
    await f.client(f.editor).reportMemberRun({ ...f.act(run.id), state, exitCode: state === 'failed' ? 1 : 0, changedPaths: [] });
    return run;
  };
  await finish('succeeded');
  change('Preis rot zeigen', 'Rot fehlte.');
  expect((await finish('failed')).task?.reasons).toEqual(['Rot fehlte.']);
  // A failed run did not settle it. The next successful one does.
  expect((await finish('succeeded')).task?.reasons).toEqual(['Rot fehlte.']);
  expect(teamCardTask(f.store, f.cardId, false).reasons).toEqual([]);
});

it('sends the approved design rules on their own, so the text can keep them apart from the description', async () => {
  const f = await fixture();
  const key = { workspaceId: f.scope.workspaceId, projectId: f.projectId };
  decideDesignGuide(f.store, { ...key, expectedRevision: 0, action: 'save', draft: { text: 'Große Umrisse.', requestScreenshot: false } });
  decideDesignGuide(f.store, { ...key, expectedRevision: 1, action: 'approve' });
  const { run } = await f.reserve();
  expect(run.task?.design).toContain('Große Umrisse.');
  // An older app reads only this field and must not lose them.
  expect(run.cardBrief).toBe(`Der Automat zeigt den Preis.\n\n${run.task!.design}`);
});

it('takes nothing but complete, bounded data from a team server', () => {
  expect(checkedCardTask({ ...task, future: 'x' })).toEqual(task);
  for (const wrong of [null, [], { ...task, criteria: 'x' }, { ...task, criteria: Array(31).fill('x') }, { ...task, criteria: ['x'.repeat(501)] },
    { ...task, labels: [1] }, { ...task, larger: { title: '', parts: [] } }, { ...task, larger: undefined }, { ...task, area: 'x'.repeat(201) },
    { ...task, reasons: ['x'.repeat(1_001)] }, { ...task, design: 'x'.repeat(4_001) }, { ...task, nextStep: 'a\0b' }])
    expect(() => checkedCardTask(wrong)).toThrow('invalid');
});

it('takes the results of earlier cards only complete and bounded, and does without them from an older server', () => {
  const card = { cardId: randomUUID(), title: 'Münzen prüfen', done: 'run', at: '2026-12-01T10:00:00.000Z', changed: false, corrected: false, withheld: false,
    notes: { new: 'Münzen zählen.', use: '', checked: '', open: '' }, git: { head: 'a'.repeat(40), committed: true, dirty: false, files: ['coins.ts'], fileCount: 1 }, code: { commit: 'a'.repeat(40), reason: 'apart' } };
  const read = (value: unknown) => checkedCardTask({ ...task, predecessors: value }).predecessors;
  expect(read([{ ...card, later: 1, code: { ...card.code, later: 1 } }])).toEqual([card]);
  expect(read([{ ...card, done: 'user', at: '', notes: null, git: null, code: null }])).toHaveLength(1);
  const { predecessors: _, ...older } = task;
  expect(checkedCardTask(older)).toEqual(older);
  for (const wrong of [null, {}, Array(9).fill(card), [null], [{ ...card, cardId: 'x' }], [{ ...card, title: ' ' }], [{ ...card, title: 'x'.repeat(201) }], [{ ...card, done: 'maybe' }], [{ ...card, at: 'gestern' }],
    [{ ...card, withheld: undefined }], [{ ...card, notes: { new: 'x' } }], [{ ...card, notes: { ...card.notes, new: 'x'.repeat(1_601) } }], [{ ...card, git: { ...card.git, files: [''] } }],
    [{ ...card, code: undefined }], [{ ...card, code: { commit: 'HEAD', reason: null } }], [{ ...card, code: { commit: null, reason: 'project' } }]]) expect(() => read(wrong)).toThrow('invalid');
});
