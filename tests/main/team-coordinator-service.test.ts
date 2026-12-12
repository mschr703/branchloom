import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { startLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';

it('boots a fresh loopback coordinator, migrates SQLite and keeps its workspace after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-service-'));
  const data = join(root, 'private-data');
  let service: Awaited<ReturnType<typeof startLoopbackTeamCoordinator>> | null = null;
  try {
    await expect(startLoopbackTeamCoordinator('relative-path')).rejects.toThrow('absolute');
    service = await startLoopbackTeamCoordinator(data);
    expect(new URL(service.address).hostname).toBe('127.0.0.1');
    expect((await (await fetch(`${service.address}/v1/health`)).json())).toEqual({ status: 'ok' });
    expect((await fetch(`${service.address}/v1/workspace`)).status).toBe(401);
    await service.close();
    service = null;

    const store = new StudioStore(join(data, 'team.sqlite'));
    const project = store.createProject({ name: 'Synthetic', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
      ownerName: 'Owner' });
    store.close();

    service = await startLoopbackTeamCoordinator(data);
    const health = await fetch(`${service.address}/v1/health`);
    expect(health.status).toBe(200);
    const workspace = await fetch(`${service.address}/v1/workspace`, {
      headers: { Authorization: `Bearer ${owner.credential}` },
    });
    expect(workspace.status).toBe(200);
    expect((await workspace.json() as { projects: Array<{ id: string }> }).projects[0]?.id).toBe(project.id);
  } finally {
    await service?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(process.platform === 'win32')('tightens existing Linux data permissions and holds umask for SQLite sidecars', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-service-modes-'));
  const data = join(root, 'data');
  const database = join(data, 'team.sqlite');
  let service: Awaited<ReturnType<typeof startLoopbackTeamCoordinator>> | null = null;
  const originalUmask = process.umask();
  try {
    mkdirSync(data, { mode: 0o755 });
    const store = new StudioStore(database);
    store.close();
    chmodSync(data, 0o755);
    chmodSync(database, 0o644);
    service = await startLoopbackTeamCoordinator(data);
    expect(process.umask()).toBe(0o077);
    expect(statSync(data).mode & 0o777).toBe(0o700);
    for (const suffix of ['', '-wal', '-shm']) {
      const file = `${database}${suffix}`;
      if (existsSync(file)) expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    await service.close();
    service = null;
    expect(process.umask()).toBe(originalUmask);
  } finally {
    await service?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
