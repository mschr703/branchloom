import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { referenceIds } from '../../src/main/card-reference-lock';
import { teamLabelCatalog } from '../../src/main/team-labels';

vi.mock('electron', () => { throw new Error('Coordinator imported the desktop browser.'); });
vi.mock('node-pty', () => { throw new Error('Coordinator imported the desktop terminal.'); });

it('can load the coordinator and open its database without a desktop runtime', async () => {
  const { COORDINATOR_API_VERSION, StudioStore, DatabaseSync, checkedSharedPlan, teamTemplateLimit, whiteboardLevelsFit,
    markCardReferences, shareProjectLabels } = await import('../../src/main/coordinator-runtime');
  expect(teamTemplateLimit).toBe(100);
  expect(checkedSharedPlan).toBeTypeOf('function');
  expect(whiteboardLevelsFit({ nodes: [], sections: [{ id: 'area', boardId: 'missing' }], edges: [], lines: [] })).toBe(false);
  expect(COORDINATOR_API_VERSION).toBe(1);
  const store = new StudioStore(':memory:');
  try {
    expect(store.db).toBeInstanceOf(DatabaseSync);
    const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    expect(tables).toEqual(expect.arrayContaining([
      { name: 'design_selections' }, { name: 'bug_scenarios' }, { name: 'bug_scenario_runs' },
    ]));
    const projectId = store.createProject({ name: 'Shared plan', path: tmpdir() }).id, columnId = store.snapshot(projectId).columns[0]!.id;
    const [glossary] = ['Glossary', 'Task'].map(title => store.createCard({ projectId, columnId, title, description: '' }).id);
    markCardReferences({ db: store.db }, [glossary!]);
    expect(referenceIds(store.db, projectId)).toEqual([glossary]);
    shareProjectLabels(store.db, projectId, [{ name: 'Stage', color: 'red' }]);
    expect(teamLabelCatalog(store.db, projectId, true)).toMatchObject([{ name: 'Stage', color: 'red', cards: 0 }]);
  } finally { store.close(); }
});

it('grants and withdraws access to a second project without changing the signed-in member', async () => {
  const { StudioStore, TeamCoordinatorHttp, bootstrapHostedWorkspace, claimHostedTeamInvite,
    addTeamProject, setTeamProjectAccess, teamMemberHasProjectCapability } = await import('../../src/main/coordinator-runtime');
  const { createTeamMemberInvite, createTeamWorkspace } = await import('../../src/main/team-workspace');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-runtime-')));
  const store = new StudioStore(join(root, 'team.sqlite'));
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true);
  try {
    const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
      dataDirectory: root, workspaceName: 'First team', projectName: 'A', ownerName: 'Owner',
    });
    const owner = readFileSync(credentialFile, 'utf8').trim();
    const invite = createTeamMemberInvite(store.db, owner, workspaceId, 'admin', projectId);
    const credential = randomBytes(32).toString('base64url');
    const { member, accountId } = claimHostedTeamInvite(store.db, {
      inviteSecret: invite.secret, displayName: 'Member', credential, requestId: randomUUID(),
    });
    const project = (name: string) => {
      const path = join(root, name);
      mkdirSync(path);
      return store.createProject({ name, path }).id;
    };
    const second = project('B');
    const other = project('C');
    const foreign = createTeamWorkspace(store.db, { workspaceName: 'Other team', projectId: other, ownerName: 'Owner' });
    const base = await server.start();
    const get = (path: string) => fetch(base + path, { headers: { Authorization: 'Bearer ' + credential }, redirect: 'error' });
    const first = { id: projectId, canEditDraft: true, canStartAgent: true };
    const check = async (shared: boolean) => {
      const response = await get('/v1/workspace');
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ accountId, member: { id: member.id, workspaceId, role: 'admin' },
        projects: shared ? [first, { id: second, canEditDraft: false, canStartAgent: false }] : [first] });
      expect(teamMemberHasProjectCapability(store.db, member.id, second, 'read')).toBe(shared);
      expect(teamMemberHasProjectCapability(store.db, member.id, second, 'edit_draft')).toBe(false);
      expect(teamMemberHasProjectCapability(store.db, member.id, other, 'read')).toBe(false);
      expect((await get('/v1/projects/' + second + '/board')).status).toBe(shared ? 200 : 403);
    };
    expect(() => addTeamProject(store.db, credential, second, true)).toThrow('Only a team owner');
    addTeamProject(store.db, owner, second, true);
    expect(() => addTeamProject(store.db, owner, other, true)).toThrow('already belongs to a team');
    expect(() => setTeamProjectAccess(store.db, foreign.credential, second, member.id, 'read')).toThrow('not permitted');
    await check(false);
    setTeamProjectAccess(store.db, owner, second, member.id, 'read');
    await check(true);
    setTeamProjectAccess(store.db, owner, second, member.id, 'none');
    await check(false);
  } finally {
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
