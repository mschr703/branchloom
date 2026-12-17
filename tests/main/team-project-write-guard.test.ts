import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { createTeamWorkspace } from '../../src/main/team-workspace';

it('rechecks write permission after the body, denies errors and still permits reads', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-project-guard-'));
  const store = new StudioStore(join(root, 'team.sqlite'));
  const allowed = vi.fn((_id: string, _version?: string) => false);
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, false, allowed);
  try {
    const project = store.createProject({ name: 'Example', path: root });
    const { credential } = createTeamWorkspace(store.db,
      { workspaceName: 'Example', ownerName: 'Owner', projectId: project.id });
    const url = await server.start() + '/v1/projects/' + project.id;
    const headers = { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json',
      'X-Branchloom-Project-Revision': '2' };
    const input = { columnId: store.snapshot(project.id).columns[0]!.id, title: 'Release notes', mutationId: randomUUID() };
    const post = () => fetch(url + '/cards', { method: 'POST', headers, body: JSON.stringify(input) });
    allowed.mockReturnValueOnce(true);
    expect((await post()).status).toBe(403);
    expect(allowed.mock.calls).toEqual([[project.id, '2'], [project.id, '2']]);
    allowed.mockImplementationOnce(() => { throw Error('Unavailable'); });
    expect((await post()).status).toBe(403);
    const read = await fetch(url + '/board', { headers });
    expect(read.status).toBe(200);
    expect((await read.json()).cards).toEqual([]);
    allowed.mockReturnValue(true);
    expect((await post()).status).toBe(200);
    const updated = await fetch(url + '/board', { headers });
    expect((await updated.json()).cards).toEqual([expect.objectContaining({ title: input.title })]);
  } finally {
    await server.close();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  }
});
