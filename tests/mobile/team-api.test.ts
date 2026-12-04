import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptInvite, board, coordinatorOrigin, projects } from '../../mobile/src/team-api';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { createMobileBridge } from '../../scripts/mobile-team-bridge.mjs';

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const origin = 'https://team.example.org';
const credential = 'A'.repeat(43);
const connection = { origin, workspaceId: id(1), memberId: id(2), displayName: 'Alex', credential };

afterEach(() => vi.unstubAllGlobals());

describe('mobile team connection', () => {
  it('allows trusted HTTPS and local integration HTTP only', () => {
    expect(coordinatorOrigin(origin)).toBe(origin);
    expect(coordinatorOrigin('http://127.0.0.1:31847')).toBe('http://127.0.0.1:31847');
    for (const address of ['http://example.org:31847', 'http://192.168.1.4:31847',
      'http://100.127.1.2:31847', 'https://a.example/path', 'https://user:pass@team.example.org']) {
      expect(() => coordinatorOrigin(address)).toThrow();
    }
  });

  it('retries an invitation using the exact client-generated identity', async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ member: {
      id: id(2), workspaceId: id(1), displayName: 'Alex', role: 'viewer', revokedAt: null,
    } }), { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const pending = { origin, secret: 'B'.repeat(43), displayName: 'Alex', credential, requestId: id(3) };
    expect(await acceptInvite(pending)).toEqual(connection);
    expect(await acceptInvite(pending)).toEqual(connection);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[0]).toBe(`${origin}/v1/invitations/accept`);
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(fetch.mock.calls[1]?.[1]?.body);
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('rejects revoked access before exposing a stale workspace', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 403 })));
    await expect(projects(connection)).rejects.toThrow('revoked or denied');
  });

  it('accepts a bounded board and rejects a card in an unknown column', async () => {
    const payload = { projectName: 'Synthetic project', observedAt: new Date().toISOString(),
      columns: [{ id: id(5), name: 'To Do' }], cards: [{ id: id(6), columnId: id(5), title: 'Review sample',
        priority: 'high', runningSince: null, memberRun: { actorName: 'Alex', state: 'running', updatedAt: new Date().toISOString() } }],
      truncated: false, recentMemberRuns: [] };
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(payload)));
    vi.stubGlobal('fetch', fetch);
    expect((await board(connection, id(4))).cards[0]?.memberRun?.actorName).toBe('Alex');
    expect(fetch.mock.calls[0]?.[1]?.headers.Authorization).toBe(`Bearer ${credential}`);
    payload.cards[0]!.columnId = id(7);
    await expect(board(connection, id(4))).rejects.toThrow('Invalid team board');
  });

  it('joins and reads the real coordinator, then loses access when revoked', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-mobile-'));
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const coordinator = new TeamCoordinatorHttp(store);
    let bridge: Awaited<ReturnType<typeof createMobileBridge>> | null = null;
    try {
      const project = store.createProject({ name: 'Synthetic mobile project', path: root });
      const column = store.snapshot(project.id).columns[0]!;
      store.createCard({ projectId: project.id, columnId: column.id, title: 'Review on phone' });
      const owner = createTeamWorkspace(store.db, { workspaceName: 'Mobile test', projectId: project.id, ownerName: 'Owner' });
      const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer');
      const local = await coordinator.start();
      bridge = await createMobileBridge(local, 0);
      expect((await fetch(`${bridge.origin}/v1/workspace/invitations`, { method: 'POST' })).status).toBe(403);
      expect((await fetch(`${bridge.origin}/v1/instance`, { headers: { Origin: 'https://other.example' } })).status).toBe(403);
      const joined = await acceptInvite({ origin: bridge.origin, secret: invite.secret, displayName: 'Phone tester',
        credential: randomBytes(32).toString('base64url'), requestId: randomUUID() });
      expect((await projects(joined)).map((item) => item.name)).toEqual(['Synthetic mobile project']);
      expect((await board(joined, project.id)).cards.map((item) => item.title)).toEqual(['Review on phone']);
      revokeTeamMember(store.db, owner.credential, joined.memberId);
      await expect(board(joined, project.id)).rejects.toThrow('revoked or denied');
    } finally { await bridge?.close(); await coordinator.close(); store.close(); rmSync(root, { force: true, recursive: true }); }
  });
});
