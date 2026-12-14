import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { claimTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';

function eventReader(reader: ReadableStreamDefaultReader<Uint8Array>) {
  let buffered = '';
  return async (name: string): Promise<Record<string, unknown>> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const boundary = buffered.indexOf('\n\n');
      if (boundary >= 0) {
        const frame = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        const event = /^event: (.+)$/m.exec(frame)?.[1];
        if (event !== name) continue;
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (!data) throw new Error('Event had no data.');
        return JSON.parse(data) as Record<string, unknown>;
      }
      const item = await reader.read();
      if (item.done) throw new Error(`Event stream ended before ${name}.`);
      buffered += new TextDecoder().decode(item.value);
    }
    throw new Error(`Timed out waiting for ${name}.`);
  };
}

it('pushes authenticated draft and presence events and ends a revoked member stream', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-events-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let now = Date.now();
  const coordinator = new TeamCoordinatorHttp(store, undefined, () => now);
  const controllers = [new AbortController(), new AbortController(), new AbortController()];
  try {
    const project = store.createProject({ name: 'Synthetic team', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Plan together', description: 'Accepted version' });
    const otherCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Different draft' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor');
    const colleagueCredential = randomBytes(32).toString('base64url');
    const colleague = claimTeamMemberInvite(store.db, { inviteSecret: invite.secret, displayName: 'Colleague',
      credential: colleagueCredential, requestId: randomUUID() });
    const viewerInvite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer');
    const viewerCredential = randomBytes(32).toString('base64url');
    claimTeamMemberInvite(store.db, { inviteSecret: viewerInvite.secret, displayName: 'Viewer',
      credential: viewerCredential, requestId: randomUUID() });
    const base = await coordinator.start();
    const eventsUrl = `${base}/v1/projects/${project.id}/cards/${card.id}/draft/events`;
    const connect = (credential: string, index: number) => fetch(eventsUrl, {
      headers: { Authorization: `Bearer ${credential}` }, signal: controllers[index]!.signal,
    });
    expect((await fetch(eventsUrl, { headers: { Authorization: `Bearer ${'x'.repeat(43)}` } })).status).toBe(401);
    const first = await connect(owner.credential, 0);
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toContain('text/event-stream');
    const firstReader = first.body!.getReader();
    const nextFirst = eventReader(firstReader);
    expect((await nextFirst('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    const second = await connect(colleagueCredential, 1);
    const secondReader = second.body!.getReader();
    const nextSecond = eventReader(secondReader);
    const twoMembers = (await nextFirst('presence')).members;
    expect(twoMembers).toEqual(expect.arrayContaining([
      { memberId: owner.owner.id, displayName: 'Owner' },
      { memberId: colleague.id, displayName: 'Colleague' },
    ]));
    expect((await nextSecond('presence')).members).toEqual(twoMembers);
    const other = await fetch(`${base}/v1/projects/${project.id}/cards/${otherCard.id}/draft/events`, {
      headers: { Authorization: `Bearer ${owner.credential}` }, signal: controllers[2]!.signal,
    });
    const nextOther = eventReader(other.body!.getReader());
    await nextFirst('presence'); await nextSecond('presence');
    expect((await nextOther('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    const draft = new Y.Doc();
    draft.getText('body').insert(0, 'Discuss the first release.');
    const update = Buffer.from(Y.encodeStateAsUpdate(draft)).toString('base64');
    const mutationId = randomUUID();
    const blocked = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${viewerCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), update }),
    });
    expect(blocked.status).toBe(403);
    expect((await (await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      headers: { Authorization: `Bearer ${owner.credential}` },
    })).json() as { revision: number }).revision).toBe(0);
    const locationUrl = `${base}/v1/projects/${project.id}/presence`;
    const clientId = randomUUID();
    const view = (cardId: string, extra = {}) => fetch(locationUrl, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ view: 'board', cardId, clientId, ...extra }),
    });
    const colleagueLocation = async () => {
      const result = await fetch(locationUrl, { headers: { Authorization: `Bearer ${owner.credential}` } });
      const { members } = await result.json() as { members: Array<{ memberId: string; cardId?: string; editing?: boolean }> };
      return members.find(person => person.memberId === colleague.id);
    };
    expect((await view(card.id, { editing: true })).status).toBe(400);
    expect((await view(card.id)).status).toBe(200);
    expect((await colleagueLocation())?.editing).toBeUndefined();
    const changed = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: mutationId, update }),
    });
    expect(changed.status).toBe(200);
    expect(await colleagueLocation()).toMatchObject({ cardId: card.id, editing: true });
    expect((await view(otherCard.id)).status).toBe(200);
    expect((await colleagueLocation())?.editing).toBeUndefined();
    await view(card.id);
    expect((await nextFirst('draft')).revision).toBe(1);
    expect((await nextSecond('draft')).revision).toBe(1);
    expect((await nextFirst('presence')).members).toEqual(expect.arrayContaining([
      { memberId: colleague.id, displayName: 'Colleague', editing: true },
      { memberId: owner.owner.id, displayName: 'Owner' },
    ]));
    expect((await nextSecond('presence')).members).toEqual(expect.arrayContaining([
      { memberId: colleague.id, displayName: 'Colleague', editing: true },
    ]));
    expect((await nextOther('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    now += 9_750;
    expect(await colleagueLocation()).toMatchObject({ editing: true, editingForMs: 250, visibleForMs: 5_250 });
    now += 1_250;
    expect((await colleagueLocation())?.editing).toBeUndefined();
    const repeat = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId, update }),
    });
    expect((await repeat.json() as { repeated: boolean }).repeated).toBe(true);
    const noOp = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), update }),
    });
    expect((await noOp.json() as { repeated: boolean; revision: number })).toMatchObject({ repeated: false, revision: 1 });
    await new Promise((resolve) => setTimeout(resolve, 5_200));
    expect((await colleagueLocation())?.editing).toBeUndefined();
    const uneditedPresence = async (next: ReturnType<typeof eventReader>) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const members = (await next('presence')).members as Array<{ memberId: string; editing?: boolean }>;
        if (!members.find((member) => member.memberId === colleague.id)?.editing) return members;
      }
      throw new Error('A replay or no-op kept the edit indicator active after its expiry.');
    };
    expect((await uneditedPresence(nextFirst)).find((member) => member.memberId === colleague.id)?.editing).toBeUndefined();
    await uneditedPresence(nextSecond);
    expect(store.snapshot(project.id).cards.find((item) => item.id === card.id)?.description).toBe('Accepted version');
    const priority = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/priority`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), expectedRevision: 0, priority: 'high' }),
    });
    expect(priority.status).toBe(200);
    expect((await nextSecond('card')).revision).toBe(1);
    const columnId = store.snapshot(project.id).columns[1]!.id;
    const moved = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/column`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), expectedRevision: 1, columnId }),
    });
    expect(moved.status).toBe(200);
    expect((await nextSecond('card')).revision).toBe(2);
    expect(store.card(card.id).columnId).toBe(columnId);
    draft.getText('body').insert(draft.getText('body').length, ' Ready for review.');
    const recentEdit = await fetch(`${base}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(draft)).toString('base64') }),
    });
    expect(recentEdit.status).toBe(200);
    expect((await nextFirst('draft')).revision).toBe(2);
    expect((await nextSecond('draft')).revision).toBe(2);
    expect((await nextFirst('presence')).members).toContainEqual({ memberId: colleague.id, displayName: 'Colleague', editing: true });
    expect((await nextSecond('presence')).members).toContainEqual({ memberId: colleague.id, displayName: 'Colleague', editing: true });
    expect(await colleagueLocation()).toMatchObject({ cardId: card.id, editing: true });
    revokeTeamMember(store.db, owner.credential, colleague.id);
    expect(await colleagueLocation()).toBeUndefined();
    // Revocation clears a still-active edit signal, before its TTL expires.
    await new Promise((resolve) => setTimeout(resolve, 5_200));
    await expect(secondReader.read()).resolves.toMatchObject({ done: true });
    expect((await nextFirst('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    draft.destroy();
  } finally {
    controllers.forEach((controller) => controller.abort());
    await coordinator.close(); store.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
