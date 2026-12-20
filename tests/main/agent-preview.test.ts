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
  const acted = vi.fn(async (action: OfflineAction) => {
    if (action.kind !== 'toggle') throw new Error('Unexpected input');
    return { y: 0, height: 640, total: 700, sections: [{ index: 0, visible: true, label: 'Read more', open: true }] };
  });
  const close = vi.fn();
  const resolve = (sid: string, cid: string) => localPreviewContext(store.db, sid, cid,
    (id, target) => bridge.previewGranted(id, target), () => true, () => true);
  const controls = new PreviewControlService({
    resolve, verify: async scope => scope.source, receipts,
    checkText: text => assertSafeModelContext([{ field: 'Preview', text }]),
    open: async (_source, _allowed, onClosed) => ({
      observe: async () => ({ y: 0, height: 640, total: 700, sections: [{ index: 0, visible: true, label: 'Read more', open: false }] }),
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
  return { store, requests, agent, profile, approval, launch, controls, bridge, id, prepare, review, acted, close, inspect, receipts };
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
