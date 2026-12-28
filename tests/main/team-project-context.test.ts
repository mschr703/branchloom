import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { addCardContextReference } from '../../src/main/card-context';
import { composeStart } from '../../src/main/start-package';
import { memberStartParts } from '../../src/main/team-start-package';
import { listTeamCardRunEvents, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { decisionPost } from '../../src/shared/team-decision';
import { checkedCardTask, type TeamCardTask } from '../../src/shared/team-card-task';
import { teamCardFixture } from './team-card-fixture';

async function fixture() {
  const f = await teamCardFixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  // The synthetic team server keeps its files in the same folder.
  writeFileSync(join(path, '.git', 'info', 'exclude'), 'team.sqlite*\n');
  const file = (name: string) => { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), name); };
  for (const name of ['docs/karte.md', 'src/route.ts']) file(name);
  git('add', '.'); git('commit', '-qm', 'Start');
  let made = 0;
  const rule = (body: string, enabled = 1) => f.store.db.prepare(`INSERT INTO review_rules (id, project_id, body, enabled, source_kind, source_id, source_label, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'plan', ?, 'Planzeile 1', '2026-12-01', ?)`).run(randomUUID(), f.projectId, body, enabled, randomUUID(), `2026-12-01T10:00:${String(59 - made++).padStart(2, '0')}.000Z`);
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  const target = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id, cardId: f.card.id, expectedRevision: revision() });
  const task = async () => (await f.client(f.editor).cardBrief({ ...target(f.editor), withTask: true }))!.task!;
  return { ...f, get store() { return f.store; }, path, git, file, rule, target, task, refer: (kind: 'file' | 'folder' | 'url', to: string) => addCardContextReference(f.store, { cardId: f.card.id, kind, target: to }) };
}

it('hands the rules of the project that are switched on to the agent of a member', async () => {
  const f = await fixture();
  expect(await f.task()).not.toHaveProperty('rules');
  f.rule('Preise immer in Cent.'); f.rule('Alte Regel.', 0); f.rule('Tests zuerst.');
  expect((await f.task()).rules).toEqual({ entries: ['Preise immer in Cent.', 'Tests zuerst.'], total: 2 });
  const deviceId = randomUUID();
  const { run } = await f.client(f.editor).reserveMemberRun({ ...f.target(f.editor), deviceId, mutationId: randomUUID(), coordinationVersion: 1 });
  expect(run.task!.rules!.total).toBe(2);
  const act = { workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId };
  expect((await f.client(f.editor).claimMemberRun(act)).run.task!.rules!.total).toBe(2);
  const reported = await f.client(f.editor).reportMemberRun({ ...act, state: 'running' });
  const { cardId, expectedRevision: _, ...project } = f.target(f.viewer);
  expect(JSON.stringify([reported, await f.client(f.viewer).board(project), await f.client(f.viewer).memberRunForCard({ ...project, cardId }),
    listTeamCardRunEvents(f.store.db, f.viewer.credential, f.projectId, cardId, 0)])).not.toContain('Cent');
  await expect(f.client(f.viewer).cardBrief({ ...f.target(f.viewer), withTask: true })).rejects.toThrow('not permitted');
});

it('keeps a rule on its device that may name credentials or private paths, and no other one', async () => {
  const f = await fixture();
  f.rule(`Anmelden mit ${'gh'}p_${'a1B2'.repeat(9)}`); f.rule(`Protokoll liegt in ${'/ho'}me/maria/protokoll.txt`); f.rule('Tests zuerst.');
  expect((await f.task()).rules).toEqual({ entries: ['Tests zuerst.'], total: 1 });
});

it('starts nothing when a rule changed after the reservation', async () => {
  const f = await fixture();
  f.rule('Tests zuerst.');
  const deviceId = randomUUID();
  const { run } = await f.client(f.editor).reserveMemberRun({ ...f.target(f.editor), deviceId, mutationId: randomUUID(), coordinationVersion: 1 });
  f.store.db.prepare("UPDATE review_rules SET body = 'Tests danach.'").run();
  await expect(f.client(f.editor).claimMemberRun({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId })).rejects.toThrow('Reload');
});

it('refuses a stale team decision on both a repeated reservation and a claim without dispatching', async () => {
  const f = await fixture(), client = f.client(f.editor), deviceId = randomUUID();
  const request = { ...f.target(f.editor), deviceId, mutationId: randomUUID(), coordinationVersion: 1 as const };
  const { run } = await client.reserveMemberRun(request);
  postTeamProjectMessage(f.store, { credential: f.owner.credential, projectId: f.projectId, mutationId: randomUUID(),
    topicCardId: null, body: decisionPost({ what: 'Move the entrance.', why: '', cards: [{ id: f.card.id, title: f.card.title }], replaces: [] }) });
  await expect(client.reserveMemberRun(request)).rejects.toThrow('Reload');
  await expect(client.claimMemberRun({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId: run.id, deviceId }))
    .rejects.toThrow('Reload');
  expect(f.store.db.prepare('SELECT state FROM team_member_runs WHERE id=?').pluck().get(run.id)).toBe('reserved');
  expect(f.store.db.prepare("SELECT 1 FROM team_member_run_events WHERE run_id=? AND kind='dispatching'").get(run.id)).toBeUndefined();
});

it('names the files and folders of a card that every device finds in the commit it starts from', async () => {
  const f = await fixture();
  expect(await f.task()).not.toHaveProperty('references');
  f.refer('file', 'docs/karte.md'); f.refer('folder', 'src'); f.refer('url', 'https://example.invalid/privat');
  // The first one was never committed. Nobody should read the second one, whoever committed it.
  f.file('Notizen.txt'); f.refer('file', 'Notizen.txt');
  f.file('.env.test'); f.git('add', '-f', '.env.test'); f.git('commit', '-qm', 'Versehen'); f.refer('file', '.env.test');
  const named = `docs/${'gh'}p_${'a1B2'.repeat(9)}.md`;
  f.file(named); f.git('add', named); f.git('commit', '-qm', 'Name'); f.refer('file', named);
  expect((await f.task()).references).toEqual({ entries: ['docs/karte.md', 'src/'], total: 2 });
  // Without being told, Git leaves out a folder if a file in it is asked for as well.
  f.refer('folder', 'docs');
  expect((await f.task()).references).toEqual({ entries: ['docs/karte.md', 'src/', 'docs/'], total: 3 });
});

it('goes by the commit, not by what lies in the folder of the owner right now', async () => {
  const f = await fixture();
  f.refer('file', 'docs/karte.md');
  rmSync(join(f.path, 'docs', 'karte.md'));
  expect((await f.task()).references).toEqual({ entries: ['docs/karte.md'], total: 1 });
  f.git('rm', '-q', 'docs/karte.md'); f.git('commit', '-qm', 'Weg');
  expect(await f.task()).not.toHaveProperty('references');
});

const task: TeamCardTask = { area: '', labels: [], nextStep: '', criteria: [], larger: null, reasons: [], design: '',
  rules: { entries: ['Preise immer in Cent.'], total: 1 }, references: { entries: ['docs/karte.md', 'src/'], total: 2 } };

it('words both as for a card of this device, and names no files of the project to an agent in another repository', () => {
  const start = (more = {}) => composeStart(memberStartParts({ title: 'Route', description: '', task, ...more }));
  expect(start().text).toContain('Read first if needed:\n- docs/karte.md\n- src/\n\nProject rules from its owner:\n- Preise immer in Cent.');
  expect(start().parts).toMatchObject([{ id: 'title' }, { id: 'references', count: 2 }, { id: 'rules', count: 1 }]);
  const elsewhere = start({ repository: { fullName: 'beispiel/anderes', defaultBranch: 'main', visibility: 'private', rules: '', privatePaths: [] } });
  expect(elsewhere.text).not.toContain('docs/karte.md');
  expect(elsewhere.text).toContain('Preise immer in Cent.');
});

it('sends every released rule and stops on a partial list from an older server', async () => {
  const f = await fixture();
  for (let index = 1; index <= 12; index++) f.rule(`Regel ${index}.`);
  const { rules } = await f.task();
  expect(rules).toMatchObject({ total: 12 });
  expect(rules!.entries).toHaveLength(12);
  const given = composeStart(memberStartParts({ title: 'Route', description: '', task: { ...task, rules } }));
  for (const word of rules!.entries) expect(given.text).toContain('- ' + word);
  expect(() => memberStartParts({ title: 'Route', description: '', task: { ...task, rules: { entries: rules!.entries.slice(0, 10), total: 12 } } })).toThrow('unvollständig');
});

it('takes nothing but complete, bounded lists from a team server', () => {
  expect(checkedCardTask(task)).toEqual(task);
  expect(() => checkedCardTask({ ...task, references: { entries: Array(21).fill('x'), total: 21 } })).toThrow('invalid');
  for (const wrong of [null, [], { entries: ['x'] }, { entries: ['x', 'y'], total: 1 }, { entries: Array(31).fill('x'), total: 31 }, { entries: ['x'.repeat(2_001)], total: 1 }, { entries: [''], total: 1 }, { entries: [], total: 1.5 }])
    for (const key of ['rules', 'references']) expect(() => checkedCardTask({ ...task, [key]: wrong }), JSON.stringify([key, wrong]).slice(0, 80)).toThrow('invalid');
});
