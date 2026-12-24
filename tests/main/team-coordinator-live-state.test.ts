import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from '../../src/main/team-coordinator-http';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, claimTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamProjectAccess } from '../../src/main/team-workspace';
import { newTypingBurstId } from '../../src/shared/team-typing';

function events(reader: ReadableStreamDefaultReader<Uint8Array>) {
  let buffered = '';
  return async (name: string): Promise<Record<string, unknown>> => {
    while (true) {
      const boundary = buffered.indexOf('\n\n');
      if (boundary >= 0) {
        const frame = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (/^event: (.+)$/m.exec(frame)?.[1] !== name) continue;
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (!data) throw new Error('Event had no data.');
        return JSON.parse(data) as Record<string, unknown>;
      }
      const item = await reader.read();
      if (item.done) throw new Error(`Stream ended before ${name}.`);
      buffered += new TextDecoder().decode(item.value);
    }
  };
}

async function expectStreamEnd(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      (async () => {
        for (let frame = 0; frame < 32; frame += 1) {
          if ((await reader.read()).done) return;
        }
        throw new Error('Revoked stream kept sending events.');
      })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Revoked stream did not close.')), 5_000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

it('shares authenticated presence and card events across two listeners without closing the other listener', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-two-listeners-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const live = new TeamCoordinatorLiveState();
  const first = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  const second = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  const controllers = [new AbortController(), new AbortController()];
  try {
    const project = store.createProject({ name: 'Synthetic team', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Plan together', description: 'Accepted version' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor');
    const colleagueCredential = randomBytes(32).toString('base64url');
    const colleague = claimTeamMemberInvite(store.db, { inviteSecret: invite.secret, displayName: 'Colleague',
      credential: colleagueCredential, requestId: randomUUID() });
    const firstBase = await first.start();
    const secondBase = await second.start();
    const presence = (base: string) => `${base}/v1/projects/${project.id}/presence`;
    const publish = (base: string, credential: string, clientId: string, view: string | null) => fetch(presence(base), {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, view }),
    });
    const read = (base: string, credential: string) => fetch(presence(base),
      { headers: { Authorization: `Bearer ${credential}` } });
    const ownerClient = randomUUID();
    const colleagueClient = randomUUID();
    expect((await publish(firstBase, owner.credential, ownerClient, 'board')).status).toBe(200);
    expect((await publish(secondBase, colleagueCredential, colleagueClient, 'workflows')).status).toBe(200);
    const crossPresence = (await (await read(secondBase, colleagueCredential)).json() as
      { members: Array<{ memberId: string; view: string }> }).members;
    expect(crossPresence).toEqual(expect.arrayContaining([
      expect.objectContaining({ memberId: owner.owner.id, view: 'board' }),
      expect.objectContaining({ memberId: colleague.id, view: 'workflows' }),
    ]));
    expect((await (await read(firstBase, owner.credential)).json() as { members: unknown[] }).members).toHaveLength(2);

    const streamUrl = (base: string) => `${base}/v1/projects/${project.id}/cards/${card.id}/draft/events`;
    const ownerStream = await fetch(streamUrl(firstBase), { headers: { Authorization: `Bearer ${owner.credential}` },
      signal: controllers[0]!.signal });
    const ownerReader = ownerStream.body!.getReader();
    const nextOwner = events(ownerReader);
    expect((await nextOwner('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    const colleagueStream = await fetch(streamUrl(secondBase), { headers: { Authorization: `Bearer ${colleagueCredential}` },
      signal: controllers[1]!.signal });
    const colleagueReader = colleagueStream.body!.getReader();
    const nextColleague = events(colleagueReader);
    expect((await nextOwner('presence')).members).toEqual(expect.arrayContaining([
      { memberId: owner.owner.id, displayName: 'Owner' },
      { memberId: colleague.id, displayName: 'Colleague' },
    ]));
    expect((await nextColleague('presence')).members).toHaveLength(2);

    const draft = new Y.Doc();
    draft.getText('body').insert(0, 'Discuss together.');
    const saved = await fetch(`${secondBase}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${colleagueCredential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(draft)).toString('base64') }),
    });
    expect(saved.status).toBe(200);
    expect((await nextOwner('draft')).revision).toBe(1);
    expect((await nextOwner('presence')).members).toEqual(expect.arrayContaining([
      { memberId: colleague.id, displayName: 'Colleague', editing: true },
    ]));
    const priority = await fetch(`${firstBase}/v1/projects/${project.id}/cards/${card.id}/priority`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), expectedRevision: 0, priority: 'high' }),
    });
    expect(priority.status).toBe(200);
    expect((await nextColleague('card')).revision).toBe(1);
    draft.destroy();

    expect((await fetch(`${firstBase}/v1/workspace/members/${colleague.id}/revoke`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}` },
    })).status).toBe(200);
    await expectStreamEnd(colleagueReader);
    expect((await read(secondBase, colleagueCredential)).status).toBe(401);
    expect((await publish(secondBase, owner.credential, randomUUID(), 'design')).status).toBe(200);
    await second.close();
    expect((await (await read(firstBase, owner.credential)).json() as { members: Array<{ memberId: string }> }).members)
      .toEqual([expect.objectContaining({ memberId: owner.owner.id, view: 'board' })]);
    expect((await publish(firstBase, owner.credential, ownerClient, 'memory')).status).toBe(200);
    expect((await nextOwner('presence')).members).toEqual([{ memberId: owner.owner.id, displayName: 'Owner' }]);
    const followUp = new Y.Doc();
    followUp.getText('body').insert(0, 'Owner is still connected.');
    const afterClose = await fetch(`${firstBase}/v1/projects/${project.id}/cards/${card.id}/draft`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(followUp)).toString('base64') }),
    });
    expect(afterClose.status).toBe(200);
    expect((await nextOwner('draft')).revision).toBe(2);
    followUp.destroy();
  } finally {
    controllers.forEach((controller) => controller.abort());
    await Promise.all([first.close(), second.close()]);
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);

it('tracks direct access changes until the last listener sharing typing activity closes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-typing-listeners-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const live = new TeamCoordinatorLiveState();
  const first = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  const second = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  const recheck = vi.spyOn(live.typing, 'recheckMember');
  try {
    const { id } = store.createProject({ name: 'Synthetic team', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const access = (value: 'read' | 'edit') => setTeamProjectAccess(store.db, owner.credential, id, editor.member.id, value);
    const people = () => live.typing.read(store, owner.credential, id, null).people.map(person => person.id);
    await first.start();
    const base = await second.start();
    await first.close();
    const response = await fetch(`${base}/v1/projects/${id}/discussion/typing`, {
      method: 'POST', headers: { Authorization: `Bearer ${editor.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: newTypingBurstId(), topicCardId: null, typing: true }),
    });
    expect(response.status).toBe(200);
    expect(people()).toEqual([editor.member.id]);
    access('read');
    access('edit');
    expect(people()).toEqual([]);
    expect(recheck).toHaveBeenCalled();
    await second.close();
    recheck.mockClear();
    access('read');
    expect(recheck).not.toHaveBeenCalled();
  } finally {
    recheck.mockRestore();
    await Promise.all([first.close(), second.close()]);
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

it('limits the draft and whiteboard streams of one member across both listeners and gives places back', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-stream-places-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const live = new TeamCoordinatorLiveState();
  const services = [new TeamCoordinatorHttp(store, undefined, Date.now, live), new TeamCoordinatorHttp(store, undefined, Date.now, live)];
  // A response that nobody holds is collected at some point, and its stream ends with it.
  const open: { control: AbortController; response: Response }[] = [];
  try {
    const project = store.createProject({ name: 'Synthetic team', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Plan together' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const reader = randomBytes(32).toString('base64url');
    claimTeamMemberInvite(store.db, { inviteSecret: createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret,
      displayName: 'Reader', credential: reader, requestId: randomUUID() });
    const bases = [await services[0]!.start(), await services[1]!.start()];
    for (const [path, places] of [[`cards/${card.id}/draft/events`, live.subscribers],
      ['whiteboard/events', live.whiteboardSubscribers]] as const) {
      const stream = async (credential: string, index: number) => {
        const control = new AbortController();
        const response = await fetch(`${bases[index % 2]}/v1/projects/${project.id}/${path}?clientId=${randomUUID()}`,
          { headers: { Authorization: `Bearer ${credential}` }, signal: control.signal });
        if (response.ok) open.push({ control, response }); else await response.arrayBuffer();
        return response.status;
      };
      for (let index = 0; index < 10; index++) expect(await stream(reader, index)).toBe(200);
      const last = open.at(-1)!;
      expect(await stream(reader, 0)).toBe(429);
      expect(await stream(reader, 1)).toBe(429);
      expect(await stream(owner.credential, 0)).toBe(200);
      last.control.abort();
      await expect.poll(() => places.size).toBe(10);
      expect(await stream(reader, 1)).toBe(200);
    }
  } finally {
    for (const { control } of open) control.abort();
    for (const service of services) await service.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
