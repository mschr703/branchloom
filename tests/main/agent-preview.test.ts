import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentBrowserBridge } from '../../src/main/agent-browser-bridge';
import { setAgentBrowserPolicy } from '../../src/main/agent-browser-policy';
import { previewApproval } from '../../src/main/agent-preview-grant';
import { BrowserReceipts } from '../../src/main/agent-preview-receipts';
import { localPreviewContext } from '../../src/main/agent-preview-scope';
import { PreviewControlService } from '../../src/main/agent-preview-service';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { assertSafeModelContext } from '../../src/main/sensitive-content';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { OfflineAction } from '../../src/shared/agent-preview';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
  vi.restoreAllMocks();
});

async function fixture() {
  const store = new StudioStore(':memory:');
  cleanup.push(() => store.close());
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push([request.method, request.url, request.headers.cookie, request.headers.authorization].join('|'));
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<details><summary>Read more</summary>Local text</details>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => { server.close(); server.closeAllConnections(); });
  const port = (server.address() as AddressInfo).port;
  const origin = 'http://127.0.0.1:' + port;
  const stamp = new Date().toISOString();
  store.db.prepare("INSERT INTO projects (id,name,path,created_at) VALUES ('p','Sample','sample',?)").run(stamp);
  store.db.prepare("INSERT INTO columns (id, project_id, name, position) VALUES ('column','p','Review',0)").run();
  const cardId = store.createCard({ projectId: 'p', columnId: 'column', title: 'Preview test' }).id;
  const agent = store.agents().find(a => a.kind === 'codex')!;
  const profile = saveDevEnvironmentProfile(store, { projectId: 'p', executable: 'fixture', args: ['127.0.0.1','{port}'], healthPath: '/', healthMarker: 'ready' });
  store.db.prepare(`INSERT INTO card_worktrees (card_id,project_id,source_root,path,branch,created_at)
    VALUES (?,'p','sample','fixture','fixture',?)`).run(cardId, stamp);
  store.db.prepare(`INSERT INTO dev_environment_runs (id,project_id,card_id,worktree_path,branch,port,state,started_at)
    VALUES ('preview','p',?,'fixture','fixture',?,'ready',?)`).run(cardId, port, stamp);
  store.db.prepare(`INSERT INTO dev_environment_actions (id,project_id,card_id,kind,source,at,outcome,profile_fingerprint,run_id)
    VALUES ('action','p',?,'start','card-button',?,'started',?,'preview')`).run(cardId, stamp, profile.fingerprint);
  const sessionId = reserveCardSession(store, { cardId, agentId: agent.id, worktreePath: 'fixture' }).id;
  recordSessionLaunch(store, { sessionId, agentKind: agent.kind, agentName: agent.name, mode: 'interactive', configuredModel: null,
    configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argv',
    git: { scope: 'card-worktree', head: null, dirty: null, checkedAt: stamp } });
  const inspect = vi.fn(async () => { throw new Error('Normal reader must stay separate.'); });
  const bridge = new AgentBrowserBridge(store, inspect);
  await bridge.start();
  cleanup.push(() => bridge.close());
  const receipts = new BrowserReceipts(store.db);
  const page = { y: 0, height: 640, total: 1152, sections: [{ index: 0, visible: true, label: 'Read more', open: false }] };
  let saved: typeof page | undefined;
  const observe = vi.fn(async () => structuredClone(page));
  const mark = vi.fn(async (keep: boolean) => {
    saved = keep ? structuredClone(page) : undefined;
    return structuredClone(page);
  });
  const restore = vi.fn(async () => {
    if (!saved) throw new Error('No start');
    Object.assign(page, saved);
    saved = undefined;
    return structuredClone(page);
  });
  const acted = vi.fn(async (action: OfflineAction) => {
    const section = page.sections[0]!;
    if (action.kind === 'toggle') section.open = !section.open;
    else { page.y = action.kind === 'down' ? 512 : 0; section.visible = !page.y; }
    return structuredClone(page);
  });
  const close = vi.fn();
  const resolve = (sid: string, cid: string) => localPreviewContext(store.db, sid, cid,
    (id, target) => bridge.previewGranted(id, target), () => true, () => true);
  const controls = new PreviewControlService({
    resolve, verify: async scope => scope.source, receipts,
    checkText: text => assertSafeModelContext([{ field: 'Preview', text }]),
    open: async (_source, _allowed, onClosed) => ({
      observe, mark, restore,
      act: acted, image: async () => Buffer.from('local-image'), close: () => { close(); onClosed(); },
    }),
  });
  bridge.setPreviewControls(controls);
  // Synthetic reader and source. No native OS listener or real project is used.
  vi.spyOn(bridge, 'reviewPreview').mockImplementation((id, agentId) => previewApproval(store, id, agentId));
  expect(bridge.reviewPreview(cardId, agent.id)).toBeNull();
  setAgentBrowserPolicy(store, { projectId: 'p', enabled: true, origin });
  const approval = bridge.reviewPreview(cardId, agent.id)!.approval;
  const launch = (approve?: string) => {
    const env = bridge.environment(sessionId, approve);
    const url = env.BRANCHLOOM_AGENT_BROWSER_URL!;
    const headers = { Authorization: 'Bearer ' + env.BRANCHLOOM_AGENT_BROWSER_TOKEN, 'Content-Type': 'application/json' };
    return {
      get: () => fetch(url, { headers }),
      post: (value: unknown) => fetch(url + '/offline', { headers, method: 'POST', body: JSON.stringify(value) }),
    };
  };
  const id = { cardId, sessionId, instanceId: 'offline-1234-example' };
  const prepare = { ...id, op: 'prepare', confirmed: true, previewId: 'preview' } as const;
  const review = async () => {
    const prepared = (await controls.user(prepare)).active!;
    return (await controls.user({ ...id, op: 'approve', revision: prepared.revision, confirmed: true })).active!;
  };
  return { store, requests, agent, profile, approval, launch, controls, bridge, id, prepare, review,
    acted, observe, mark, restore, close, inspect, receipts };
}

it('keeps the approved reader and offline handoff separate, and only returns a note to the original live grant', async () => {
  const f = await fixture();
  const reader = f.launch();
  expect((await reader.post({ op: 'status' })).status).toBe(403);
  await expect(f.controls.user(f.prepare)).rejects.toThrow();
  expect(f.requests).toEqual([]);
  const peer = f.launch(f.approval);
  expect((await peer.get()).status).toBe(403);
  expect((await reader.get()).status).toBe(401);
  expect(f.inspect).not.toHaveBeenCalled();
  expect(await (await peer.post({ op: 'status' })).json()).toEqual({ state: 'waiting' });
  const initial = await f.controls.user(f.prepare);
  expect(initial.active?.owner).toBe('review');
  expect(await (await peer.post({ op: 'status' })).json()).toEqual({ state: 'review' });
  const active = (await f.controls.user({ ...f.id, op: 'approve', confirmed: true, revision: initial.active!.revision })).active!;
  const propose = { op: 'propose', revision: active.revision, action: { kind: 'toggle', index: 0 } };
  for (const data of [{ op: 'take' }, { op: 'approve' }, { op: 'receive' }, { ...propose, selector: 'button' },
    { ...propose, action: { ...propose.action, x: 1 } }, { ...propose, action: { kind: 'click', x: 2, y: 3 } }])
    expect((await peer.post(data)).status).toBe(409);
  expect((await peer.post(propose)).status).toBe(200);
  expect(f.acted).not.toHaveBeenCalled();
  const request = (await f.controls.user({ ...f.id, op: 'status' })).active!;
  const acted = (await f.controls.user({ ...f.id, op: 'decide', revision: request.revision, proposalId: request.proposal!.id, approved: true })).active!;
  expect(f.acted).toHaveBeenCalledTimes(1);
  expect(acted.page.sections[0]?.open).toBe(true);
  await peer.post({ ...propose, revision: acted.revision });
  const before = (await f.controls.user({ ...f.id, op: 'status' })).active!;
  const user = (await f.controls.user({ ...f.id, op: 'take', confirmed: true, revision: before.revision })).active!;
  expect(user.proposal).toBeNull();
  expect(await (await peer.post({ op: 'status' })).json()).toEqual({ state: 'user' });
  expect((await peer.post({ ...propose, revision: user.revision })).status).toBe(409);
  await expect(f.controls.user({ ...f.id, op: 'decide', revision: before.revision, proposalId: before.proposal!.id, approved: true })).rejects.toThrow();
  const submission = { ...f.id, op: 'return', confirmed: true, revision: user.revision, note: 'Continue here' } as const;
  await expect(f.controls.user({ ...submission, note: 'Reject\ncontrols' })).rejects.toThrow();
  expect((await f.controls.user(submission)).receipt?.state).toBe('pending');
  expect(f.receipts.latest('other-session', f.id.cardId)).toBeNull();
  const result = await (await peer.post({ op: 'receive' })).json();
  expect(result.note).toBe(submission.note);
  expect(result.page.sections[0].open).toBe(true);
  expect(JSON.stringify(result)).not.toContain('Local text');
  expect((await peer.post({ op: 'receive' })).status).toBe(409);
  expect((await peer.post({ op: 'ack', nonce: 'wrong' })).status).toBe(409);
  expect(f.receipts.latest(f.id.sessionId, f.id.cardId)?.state).toBe('fetched');
  expect((await peer.post({ op: 'ack', nonce: result.nonce })).status).toBe(200);
  expect((await peer.post({ op: 'ack', nonce: result.nonce })).status).toBe(409);
  f.bridge.revoke(f.id.sessionId);
  expect((await peer.post({ op: 'status' })).status).toBe(401);
  expect(f.close).toHaveBeenCalledTimes(1);
  const persisted = new BrowserReceipts(f.store.db).latest(f.id.sessionId, f.id.cardId);
  expect(persisted).toMatchObject({ state: 'acknowledged', opened: [0] });
  expect(JSON.stringify(persisted)).not.toContain(submission.note);
  expect(f.requests).toEqual(['GET|/||']);
}, 20_000);

async function humanPreview() {
  const f = await fixture();
  const peer = f.launch(f.approval);
  const approved = await f.review();
  const human = (await f.controls.user({ ...f.id, op: 'take', confirmed: true, revision: approved.revision })).active!;
  const demo = (op: 'demo-start' | 'demo-discard' | 'demo-replay', revision: number) =>
    f.controls.user({ ...f.id, op, confirmed: true, revision }).then(result => result.active!);
  const move = (revision: number, action: OfflineAction) =>
    f.controls.user({ ...f.id, op: 'move', action, revision }).then(result => result.active!);
  return { ...f, peer, human, demo, move };
}

it('replays only deliberate human steps from a single marked position, without new requests or protocol disclosure', async () => {
  const f = await humanPreview();
  const toggle = { kind: 'toggle', index: 0 } as const;
  const unrecorded = await f.move(f.human.revision, { kind: 'down' });
  expect(unrecorded.demo).toBeUndefined();
  expect(f.mark).not.toHaveBeenCalled();
  await expect(f.demo('demo-start', f.human.revision)).rejects.toThrow();
  const start = await f.demo('demo-start', unrecorded.revision);
  expect(start.demo).toEqual({ startY: 512, state: 'recording', steps: [] });
  for (const op of ['demo-start', 'demo-replay', 'demo-discard'])
    expect((await f.peer.post({ op, confirmed: true, revision: start.revision })).status).toBe(409);
  await expect(f.demo('demo-start', start.revision)).rejects.toThrow();
  await expect(f.demo('demo-replay', start.revision)).rejects.toThrow();
  await expect(f.move(start.revision, toggle)).rejects.toThrow();
  const steps: OfflineAction[] = [{ kind: 'up' }, toggle, { kind: 'down' }, { kind: 'up' }, toggle];
  let end = start;
  for (const step of steps) end = await f.move(end.revision, step);
  expect(end.demo?.steps).toHaveLength(5);
  expect(end.demo?.steps[1]).toEqual({ ...toggle, open: true, y: 0 });
  expect(end.demo?.steps[4]).toEqual({ ...toggle, open: false, y: 0 });
  const submit = { ...f.id, op: 'return', confirmed: true, note: 'Continue from here' } as const;
  await expect(f.controls.user({ ...submit, revision: end.revision })).rejects.toThrow();
  await expect(f.move(end.revision, toggle)).rejects.toThrow();
  await expect(f.demo('demo-replay', start.revision)).rejects.toThrow();
  expect(f.restore).not.toHaveBeenCalled();
  const matched = await f.demo('demo-replay', end.revision);
  expect(f.restore).toHaveBeenCalledTimes(1);
  expect(f.acted.mock.calls.map(([action]) => action)).toEqual([{ kind: 'down' }, ...steps, ...steps]);
  expect(matched.demo).toEqual({ ...end.demo, state: 'matched' });
  expect(matched.page).toEqual(end.page);
  expect(matched.stepsLeft).toBe(8);
  expect(JSON.stringify(matched.demo)).not.toContain('Read more');
  await expect(f.demo('demo-replay', matched.revision)).rejects.toThrow();
  await expect(f.move(matched.revision, toggle)).rejects.toThrow();
  expect(await (await f.peer.post({ op: 'status' })).json()).toEqual({ state: 'user' });
  expect(f.receipts.latest(f.id.sessionId, f.id.cardId)).toBeNull();
  const submitted = await f.controls.user({ ...submit, revision: matched.revision });
  expect(submitted.active?.demo).toBeUndefined();
  const message = await (await f.peer.post({ op: 'receive' })).json();
  expect(message.note).toBe(submit.note);
  expect(Object.keys(message).sort()).toEqual(['handoffId', 'nonce', 'note', 'page']);
  expect(f.requests).toEqual(['GET|/||']);
});

it('rejects unconfirmed, remote, injected and stale demonstrations and forgets discarded steps', async () => {
  const f = await fixture();
  f.launch(f.approval);
  const approved = await f.review();
  const start = { ...f.id, op: 'demo-start', confirmed: true, revision: approved.revision } as const;
  await expect(f.controls.user(start)).rejects.toThrow();
  const user = (await f.controls.user({ ...start, op: 'take' })).active!;
  for (const forbidden of [{ instanceId: 'old-copy' }, { sessionId: 'other' }, { cardId: 'other' },
    { confirmed: false }, { steps: [] }, { y: 10 }, { selector: 'button' }])
    await expect(f.controls.user(Object.assign({ ...start, revision: user.revision }, forbidden))).rejects.toThrow();
  expect(f.mark).not.toHaveBeenCalled();
  const marked = (await f.controls.user({ ...start, revision: user.revision })).active!;
  const moved = (await f.controls.user({ ...f.id, op: 'move', revision: marked.revision, action: { kind: 'down' } })).active!;
  const end = (await f.controls.user({ ...start, op: 'demo-discard', revision: moved.revision })).active!;
  expect(end.demo).toBeUndefined();
  expect(end.page.y).toBe(512);
  expect(f.mark.mock.calls).toEqual([[true], [false]]);
  await expect(f.controls.user({ ...start, op: 'demo-replay', revision: end.revision })).rejects.toThrow();
  expect(f.restore).not.toHaveBeenCalled();
  expect((await f.controls.user({ ...start, revision: end.revision })).active?.demo?.steps).toEqual([]);
});

it('allows immediate close during replay, blocks overlapping operations and ignores the late reset', async () => {
  const f = await humanPreview();
  const start = await f.demo('demo-start', f.human.revision);
  const end = await f.move(start.revision, { kind: 'down' });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const enteredRestore = new Promise<void>(resolve => { entered = resolve; });
  f.restore.mockImplementationOnce(async () => { entered(); await wait; return start.page; });
  const replay = f.demo('demo-replay', end.revision);
  await enteredRestore;
  await expect(f.demo('demo-replay', end.revision)).rejects.toThrow();
  await expect(f.demo('demo-discard', end.revision)).rejects.toThrow();
  await expect(f.move(end.revision, { kind: 'up' })).rejects.toThrow();
  expect((await f.controls.user({ ...f.id, op: 'close' })).active).toBeNull();
  release();
  await expect(replay).rejects.toThrow();
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.acted).toHaveBeenCalledTimes(1);
  expect(f.receipts.latest(f.id.sessionId, f.id.cardId)).toBeNull();
});

it.each(['before', 'restore', 'middle', 'revoked'] as const)('closes on a changed offline demonstration at %s', async where => {
  const f = await humanPreview();
  const start = await f.demo('demo-start', f.human.revision);
  const first = await f.move(start.revision, { kind: 'down' });
  const end = await f.move(first.revision, { kind: 'up' });
  const altered = structuredClone(end.page);
  altered.sections[0]!.visible = false;
  if (where === 'before') f.observe.mockResolvedValueOnce(altered);
  if (where === 'restore') f.restore.mockResolvedValueOnce(altered);
  if (where === 'middle') f.acted.mockResolvedValueOnce({ ...first.page, total: first.page.total + 1 });
  if (where === 'revoked') f.acted.mockImplementationOnce(async () => {
    f.store.db.exec('UPDATE cards SET content_revision=content_revision+1');
    return first.page;
  });
  await expect(f.demo('demo-replay', end.revision)).rejects.toThrow();
  expect(f.restore).toHaveBeenCalledTimes(where === 'before' ? 0 : 1);
  expect(f.acted).toHaveBeenCalledTimes(where === 'before' || where === 'restore' ? 2 : 3);
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.controls.owns(f.id.sessionId)).toBe(false);
  expect(f.receipts.latest(f.id.sessionId, f.id.cardId)).toBeNull();
  expect(f.requests).toEqual(['GET|/||']);
});

it('checks the actual launch, preview, agent settings and card revision and expires pending returns', async () => {
  const f = await fixture();
  f.launch(f.approval);
  const { cardId, sessionId } = f.id;
  const status = () => f.controls.user({ cardId, sessionId, op: 'status' });
  for (const statement of ["UPDATE sessions SET worktree_path='other'", "UPDATE cards SET content_revision=content_revision+1",
    "UPDATE agents SET model='different'", "UPDATE agents SET command='unexpected'", "UPDATE session_usage_origins SET origin='queue'",
    "UPDATE session_run_evidence SET profile_argument_count=1", "UPDATE dev_environment_profiles SET health_marker='changed'",
    "UPDATE dev_environment_runs SET port=1", "UPDATE dev_environment_actions SET outcome='rejected'", 'UPDATE agent_browser_policy SET enabled=0']) {
    f.store.db.exec('SAVEPOINT mutation');
    try {
      f.store.db.exec(statement);
      expect((await status()).available, statement).toBe(false);
    } finally { f.store.db.exec('ROLLBACK TO mutation; RELEASE mutation'); }
  }
  expect((await status()).available).toBe(true);
  const view = await f.review();
  const user = await f.controls.user({ ...f.id, op: 'take', confirmed: true, revision: view.revision });
  await f.controls.user({ ...f.id, op: 'return', confirmed: true, revision: user.active!.revision, note: 'Pending' });
  f.store.finishSession(sessionId, 'stopped', null);
  expect((await status()).active).toBeNull();
  expect(f.receipts.latest(sessionId, cardId)?.state).toBe('expired');
  expect(f.receipts.latest(sessionId, 'another')).toBeNull();
  expect(f.close).toHaveBeenCalledTimes(1);
});

it('does not reopen an old instance after closure or review an already changed preview', async () => {
  const f = await fixture();
  const peer = f.launch(f.approval);
  await f.controls.user(f.prepare);
  await f.controls.user({ ...f.id, op: 'close' });
  expect(await (await peer.post({ op: 'status' })).json()).toEqual({ state: 'closed' });
  await f.controls.user({ ...f.prepare, instanceId: 'new-preview-instance' });
  await expect(f.controls.user({ ...f.id, op: 'close' })).rejects.toThrow();
  expect(f.controls.owns(f.id.sessionId)).toBe(true);
  f.bridge.revokeProject('p');
  expect(f.close).toHaveBeenCalledTimes(2);
  saveDevEnvironmentProfile(f.store, { ...f.profile, healthMarker: 'changed' });
  expect(() => f.launch(f.approval)).toThrow('approval changed');
});
