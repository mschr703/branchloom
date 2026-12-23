import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { teamPrompts } from '../../src/main/team-prompts';
import { acceptTeamMemberInvite, addTeamProject, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { teamPromptConflict, teamPromptFull, teamPromptLimit, teamPromptPendingLimit, type TeamPromptEntry,
  type TeamPromptRequest, type TeamPromptScope } from '../../src/shared/team-prompts';

const denied = 'Team action is not permitted.';
const mutation = () => ({ confirmed: true as const, mutationId: randomUUID() });
const propose = (name = 'Review notes') => ({ action: 'propose' as const, ...mutation(),
  prompt: { name, icon: 'check' as const, message: 'Summarize {card} for {project} using {selection}.' } });
const decide = (action: 'publish' | 'decline' | 'remove' | 'withdraw', { id, revision }: TeamPromptEntry) =>
  ({ action, id, revision, ...mutation() });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'team-prompts-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const team = createTeamWorkspace(store.db, { workspaceName: 'Team', ownerName: 'Owner', projectId });
  const { workspaceId } = team;
  function account(id: string, credential: string) {
    const run = (operation: TeamPromptRequest['operation'] = { action: 'read' }, scope: Partial<TeamPromptScope> = {}) =>
      teamPrompts(store.db, credential, { projectId, workspaceId, expectedMemberId: id, operation, ...scope });
    return { id, credential, run };
  }
  function invite(role: 'viewer' | 'editor' | 'admin') {
    const invite = createTeamMemberInvite(store.db, team.credential, workspaceId, role);
    const user = acceptTeamMemberInvite(store.db, invite.secret, role);
    return account(user.member.id, user.credential);
  }
  return { root, projectId, workspaceId, owner: account(team.owner.id, team.credential), invite,
    get store() { return store; },
    restart() { store.close(); store = new StudioStore(file); } };
}

it('shares only a reviewed copy, with no side effects on cards or agent runs', () => {
  const f = fixture();
  const author = f.invite('viewer'), other = f.invite('viewer'), admin = f.invite('admin');
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, author.id, 'read');
  const op = propose();
  const saved = author.run(op);
  const entry = saved.entries[0]!;
  expect(saved).toEqual({ workspaceId: f.workspaceId, projectId: f.projectId, memberId: author.id, canPublish: false,
    entries: [{ id: entry.id, revision: 1, authorId: author.id, state: 'pending', prompt: op.prompt }],
    receipt: { mutationId: op.mutationId, repeated: false } });
  const original = { ...op.prompt };
  op.prompt.message = 'Edited locally';
  entry.prompt.name = 'Edited in the response';
  expect(other.run().entries).toEqual([]);
  expect(f.owner.run()).toMatchObject({ canPublish: true, entries: [{ prompt: original }] });
  expect(admin.run()).toMatchObject({ canPublish: true, entries: [{ prompt: original }] });
  for (const action of ['publish', 'decline', 'remove'] as const)
    expect(() => author.run(decide(action, entry))).toThrow(denied);
  expect(() => other.run(decide('withdraw', entry))).toThrow(teamPromptConflict);
  expect(() => admin.run(decide('withdraw', entry))).toThrow(teamPromptConflict);
  expect(() => admin.run(decide('remove', entry))).toThrow(teamPromptConflict);
  expect(() => f.owner.run({ ...decide('publish', entry), revision: 2 })).toThrow(teamPromptConflict);

  const publication = admin.run(decide('publish', entry));
  const published = { ...entry, prompt: original, state: 'published', revision: 2 };
  expect(publication.entries).toEqual([published]);
  expect(other.run().entries).toEqual([published]);
  expect(() => author.run(decide('withdraw', entry))).toThrow(teamPromptConflict);
  expect(() => f.owner.run(decide('remove', entry))).toThrow(teamPromptConflict);
  expect(() => f.owner.run(decide('decline', publication.entries[0]!))).toThrow(teamPromptConflict);
  expect(f.store.snapshot(f.projectId).cards).toEqual([]);
  expect(f.store.runningSessionsForProject(f.projectId)).toEqual([]);
  expect(f.store.db.prepare('SELECT 1 FROM team_agent_launches').get()).toBeUndefined();
});

it('rolls back a proposal when its receipt cannot be saved and accepts the same command exactly once', () => {
  const { store, owner } = fixture();
  const { db } = store;
  const op = propose();
  db.exec(`CREATE TEMP TRIGGER fail_prompt_receipt BEFORE INSERT ON main.team_prompt_commands
    BEGIN SELECT RAISE(ABORT, 'Receipt write failed'); END;`);
  expect(() => owner.run(op)).toThrow('Receipt write failed');
  expect(db.prepare('SELECT 1 FROM team_prompts').get()).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM team_prompt_commands').get()).toBeUndefined();
  db.exec('DROP TRIGGER temp.fail_prompt_receipt');

  const saved = owner.run(op);
  expect(saved).toMatchObject({ entries: [{ state: 'pending', revision: 1, authorId: owner.id, prompt: op.prompt }],
    receipt: { mutationId: op.mutationId, repeated: false } });
  expect(owner.run(op)).toEqual({ ...saved, receipt: { mutationId: op.mutationId, repeated: true } });
  expect(db.prepare('SELECT mutation_id FROM team_prompt_commands').pluck().all()).toEqual([op.mutationId]);
});

it('isolates projects, members, credentials and workspaces, including retries', () => {
  const f = fixture();
  const { owner, store, projectId, workspaceId } = f;
  const viewer = f.invite('viewer');
  const op = propose();
  const pending = viewer.run(op).entries[0]!;
  for (const scope of [{ projectId: randomUUID() }, { workspaceId: randomUUID() }, { expectedMemberId: owner.id }]) {
    expect(() => viewer.run(undefined, scope)).toThrow(denied);
    expect(() => viewer.run(op, scope)).toThrow(denied);
  }
  expect(() => teamPrompts(store.db, 'invalid', { projectId, workspaceId, expectedMemberId: viewer.id, operation: op }))
    .toThrow(denied);
  const path = join(f.root, 'second');
  mkdirSync(path);
  const second = { projectId: store.createProject({ name: 'Second', path }).id };
  addTeamProject(store.db, owner.credential, second.projectId);
  expect(owner.run(undefined, second).entries).toEqual([]);
  expect(() => owner.run(decide('publish', pending), second)).toThrow(teamPromptConflict);
  expect(() => viewer.run(op, second)).toThrow(teamPromptConflict);
  expect(() => owner.run(op)).toThrow(teamPromptConflict);
  expect(() => viewer.run({ ...op, prompt: propose('A different name').prompt })).toThrow(teamPromptConflict);
  setTeamProjectAccess(store.db, owner.credential, projectId, viewer.id, 'none');
  expect(() => viewer.run(op)).toThrow(denied);
  expect(() => viewer.run()).toThrow(denied);
  expect(() => owner.run(decide('publish', pending))).toThrow(teamPromptConflict);
  expect(owner.run(decide('decline', pending)).entries).toEqual([]);
  expect(viewer.run(propose(), second).entries).toHaveLength(1);
  revokeTeamMember(store.db, owner.credential, viewer.id);
  expect(() => viewer.run(undefined, second)).toThrow(denied);
});

it('requires both the admin role and current project permissions before revealing proposals or replaying decisions', () => {
  const f = fixture();
  const { owner, projectId, store } = f;
  const viewer = f.invite('viewer'), admin = f.invite('admin'), editor = f.invite('editor');
  const first = viewer.run(propose()).entries[0]!;
  const publish = decide('publish', first);
  for (const right of ['manage_task', 'accept_plan'] as const)
    setTeamCapabilityGrant(store.db, owner.credential, projectId, editor.id, right, true);
  expect(editor.run()).toMatchObject({ canPublish: false, entries: [] });
  expect(() => editor.run(publish)).toThrow(denied);
  setTeamProjectAccess(store.db, owner.credential, projectId, admin.id, 'read');
  expect(admin.run()).toMatchObject({ canPublish: false, entries: [] });
  expect(() => admin.run(publish)).toThrow(denied);
  setTeamProjectAccess(store.db, owner.credential, projectId, admin.id, 'edit');
  const published = admin.run(publish).entries[0]!;
  viewer.run(propose('Still awaiting review'));
  changeTeamMemberRole(store.db, { credential: owner.credential, memberId: admin.id, role: 'viewer',
    expectedRevision: 0, mutationId: randomUUID() });
  expect(admin.run()).toMatchObject({ canPublish: false, entries: [published] });
  expect(() => admin.run(publish)).toThrow(denied);
  expect(() => admin.run(decide('remove', published))).toThrow(denied);
});

it.each(['withdraw', 'decline'] as const)('cannot revive a proposal after %s, even after restart', action => {
  const f = fixture();
  const viewer = f.invite('viewer');
  const op = propose();
  const entry = viewer.run(op).entries[0]!;
  const change = decide(action, entry);
  const actor = action === 'withdraw' ? viewer : f.owner;
  expect(actor.run(change).entries).toEqual([]);
  f.restart();
  expect(actor.run(change)).toMatchObject({ entries: [], receipt: { repeated: true } });
  expect(viewer.run(op)).toMatchObject({ entries: [], receipt: { repeated: true } });
  expect(() => f.owner.run(decide('publish', entry))).toThrow(teamPromptConflict);
  const next = viewer.run(propose()).entries[0]!;
  expect(next.id).not.toBe(entry.id);
  expect(() => f.owner.run(decide('publish', entry))).toThrow(teamPromptConflict);
  expect(f.owner.run().entries).toEqual([next]);
});

it('handles lost replies after restart without duplicating a publication or retaining removed text in receipts', () => {
  const f = fixture();
  const author = f.invite('viewer');
  const op = propose();
  const entry = author.run(op).entries[0]!;
  f.restart();
  const { message, icon, name } = op.prompt;
  const retry = author.run({ ...op, prompt: { message, icon, name } });
  expect(retry).toMatchObject({ entries: [entry], receipt: { repeated: true } });
  const publish = decide('publish', entry);
  const published = f.owner.run(publish).entries[0]!;
  f.restart();
  expect(f.owner.run(publish)).toMatchObject({ entries: [published], receipt: { repeated: true } });
  expect(() => f.owner.run({ ...publish, action: 'remove' })).toThrow(teamPromptConflict);
  const remove = decide('remove', published);
  expect(f.owner.run(remove).entries).toEqual([]);
  f.restart();
  for (const result of [author.run(op), f.owner.run(publish), f.owner.run(remove)])
    expect(result).toMatchObject({ entries: [], receipt: { repeated: true } });
  const commands = f.store.db.prepare('SELECT * FROM team_prompt_commands').all();
  expect(commands).toHaveLength(3);
  expect(JSON.stringify(commands)).not.toContain(name);
  expect(JSON.stringify(commands)).not.toContain(message);
  author.run(propose());
  f.store.db.prepare('DELETE FROM team_projects WHERE project_id = ?').run(f.projectId);
  expect(f.store.db.prepare('SELECT 1 FROM team_prompts').get()).toBeUndefined();
  expect(f.store.db.prepare('SELECT 1 FROM team_prompt_commands').get()).toBeUndefined();
  expect(() => f.owner.run()).toThrow(denied);
});

it('allows separate private proposals of the same text but only one published copy', () => {
  const f = fixture();
  const a = f.invite('viewer'), b = f.invite('viewer');
  const first = a.run(propose()).entries[0]!;
  expect(() => a.run(propose())).toThrow(teamPromptConflict);
  const second = b.run(propose()).entries[0]!;
  expect(second.id).not.toBe(first.id);
  expect(b.run().entries).toEqual([second]);
  f.owner.run(decide('publish', first));
  expect(() => f.owner.run(decide('publish', second))).toThrow(teamPromptConflict);
  expect(() => f.invite('viewer').run(propose())).toThrow(teamPromptConflict);
  expect(b.run(decide('withdraw', second)).entries).toHaveLength(1);
});

it('rejects invalid or sensitive bodies and rolls back an unsafe publication and its receipt', () => {
  const f = fixture();
  const { owner, store } = f;
  const op = propose();
  const sensitive = 'sk-' + 'X'.repeat(32);
  for (const invalid of [{ ...op, confirmed: false }, { ...op, prompts: [op.prompt] }, { ...op, mutationId: 'invalid' },
    ...[{ id: randomUUID() }, { favorite: true }, { name: '' }, { icon: 'unlisted' }, { message: '{unknown}' },
      { message: 'x'.repeat(601) }, { name: sensitive }, { message: sensitive }]
      .map(fields => ({ ...op, prompt: { ...op.prompt, ...fields } }))]) {
    expect(() => owner.run(invalid as TeamPromptRequest['operation'])).toThrow('Invalid request body');
  }
  expect(store.db.prepare('SELECT 1 FROM team_prompt_commands').get()).toBeUndefined();
  const entry = owner.run(op).entries[0]!;
  const publish = decide('publish', entry);
  expect(() => owner.run({ ...publish, prompt: op.prompt } as TeamPromptRequest['operation'])).toThrow('Invalid request body');
  store.db.prepare('UPDATE team_prompts SET message = ? WHERE id = ?').run(sensitive, entry.id);
  expect(() => owner.run()).toThrow('Invalid request body');
  expect(() => owner.run(publish)).toThrow('Invalid request body');
  expect(store.db.prepare('SELECT state, revision FROM team_prompts').get()).toEqual({ state: 'pending', revision: 1 });
  expect(store.db.prepare('SELECT 1 FROM team_prompt_commands WHERE mutation_id = ?').get(publish.mutationId)).toBeUndefined();
  expect(owner.run(decide('decline', entry)).entries).toEqual([]);
});

it('bounds open proposals per author and project separately from published templates', () => {
  const f = fixture();
  const { owner } = f;
  for (let i = 0; i < teamPromptLimit; i++) {
    const next = owner.run(propose('Public ' + i)).entries[0]!;
    owner.run(decide('publish', next));
  }
  const last = owner.run().entries[0]!;
  const viewers = Array.from({ length: Math.ceil(teamPromptLimit / teamPromptPendingLimit) }, () => f.invite('viewer'));
  for (let i = 0; i < teamPromptLimit; i++) {
    const author = viewers[Math.floor(i / teamPromptPendingLimit)]!;
    author.run(propose('Pending ' + i));
    if (i + 1 === teamPromptPendingLimit) expect(() => author.run(propose('One too many'))).toThrow(teamPromptFull);
  }
  const library = owner.run();
  expect(library.entries).toHaveLength(2 * teamPromptLimit);
  const proposal = library.entries.find(entry => entry.state === 'pending')!;
  const publish = decide('publish', proposal);
  expect(() => owner.run(propose('No space'))).toThrow(teamPromptFull);
  expect(() => owner.run(publish)).toThrow(teamPromptFull);
  owner.run(decide('remove', last));
  expect(owner.run(publish).receipt?.repeated).toBe(false);
  expect(owner.run(propose('New space')).entries).toHaveLength(2 * teamPromptLimit);
});
