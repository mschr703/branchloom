import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentBrowserBridge } from '../../src/main/agent-browser-bridge';
import { setAgentBrowserPolicy } from '../../src/main/agent-browser-policy';
import { agentBrowserSteps, checkedAgentBrowserStep, pageMayAsk, pageMayGo, type LiveBrowser } from '../../src/main/agent-browser-steps';
import { StudioStore } from '../../src/main/store';
import { NO_BROWSER_RIGHTS, type AgentBrowserRights, type AgentBrowserStep } from '../../src/shared/agent-browser';

const HERE = 'http://127.0.0.1:41001', NEXT = 'http://127.0.0.1:41002', API = 'http://127.0.0.1:8000', FONTS = 'https://fonts.example';
const only = (change: Partial<AgentBrowserRights> = {}): AgentBrowserRights => ({ ...NO_BROWSER_RIGHTS, targets: [], ...change });

describe('what the page of an agent may ask for', () => {
  const may = (rights: AgentBrowserRights, url: string, method = 'GET', foreign = (_port: number) => false) => pageMayAsk({ origin: HERE, rights, foreign }, url, method);
  it('is only its own address, and only reading, until more is allowed', () => {
    expect(may(only(), `${HERE}/shop`)).toBe(true);
    expect(may(only(), 'ws://127.0.0.1:41001/hmr')).toBe(true);
    for (const url of [`${NEXT}/`, `${FONTS}/a.css`, 'http://localhost:41001/', 'https://127.0.0.1:41001/', 'file:///etc/passwd', 'nonsense']) expect(may(only(), url), url).toBe(false);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      expect(may(only({ navigate: true, reload: true }), `${HERE}/buy`, method)).toBe(false);
      expect(may(only({ click: true }), `${HERE}/buy`, method)).toBe(true);
      expect(may(only({ type: true }), `${HERE}/buy`, method)).toBe(true);
    }
  });
  it('reaches further addresses only by name, and never sends anything off this device', () => {
    const rights = only({ click: true, targets: [FONTS, API] });
    expect(may(rights, `${FONTS}/a.css`)).toBe(true);
    expect(may(rights, 'https://fonts.example.evil.example/a.css')).toBe(false);
    expect(may(rights, `${FONTS}/collect`, 'POST')).toBe(false);
    expect(may(rights, `${API}/cart`, 'POST')).toBe(true);
    expect(may(only({ targets: [API] }), `${API}/cart`, 'POST')).toBe(false);
  });
  it('never includes the preview of another card, whatever was allowed before', () => {
    expect(may(only({ click: true }), `${HERE}/`, 'GET', port => port === 41001)).toBe(false);
    expect(may(only({ targets: [NEXT] }), `${NEXT}/`, 'GET', port => port === 41002)).toBe(false);
    expect(may(only({ targets: [NEXT] }), `${NEXT}/`)).toBe(true);
  });
  it('may go to another page only with the right to navigate', () => {
    const go = (rights: AgentBrowserRights, url: string) => pageMayGo({ origin: HERE, rights, foreign: () => false }, `${HERE}/shop`, url);
    expect(go(only({ click: true }), `${HERE}/account`)).toBe(false);
    expect(go(only({ click: true }), `${HERE}/shop#top`)).toBe(true);
    expect(go(only({ navigate: true }), `${HERE}/account`)).toBe(true);
    expect(go(only({ navigate: true }), `${FONTS}/`)).toBe(false);
    expect(go(only({ navigate: true, targets: [FONTS] }), `${FONTS}/`)).toBe(true);
    expect(go(only({ navigate: true }), 'javascript:alert(1)')).toBe(false);
  });
});

it('accepts only the known steps and no script', () => {
  expect(checkedAgentBrowserStep({ action: 'open', path: '/shop' })).toEqual({ action: 'open', path: '/shop' });
  expect(checkedAgentBrowserStep({ action: 'type', state: 'abcdef012345', element: 2, text: 'Hallo' })).toEqual({ action: 'type', state: 'abcdef012345', element: 2, text: 'Hallo' });
  for (const wrong of [null, [], { action: 'eval', script: '1' }, { action: 'reload', script: '1' }, { action: 'navigate', path: 'https://a.example' }, { action: 'navigate' }, { action: 'click', element: 1 },
    { action: 'click', state: 'abcdef012345', element: -1 }, { action: 'click', state: 'abcdef012345', element: 1.5 }, { action: 'click', state: 'x"+1', element: 1 },
    { action: 'type', state: 'abcdef012345', element: 1, text: 'a'.repeat(1001) }, { action: 'type', state: 'abcdef012345', element: 1, text: 'a\u0000b' }, { action: 'click', state: 'abcdef012345', element: 1, selector: 'a' }])
    expect(() => checkedAgentBrowserStep(wrong), JSON.stringify(wrong)).toThrow();
});

describe('steps of a running card agent', () => {
  let root: string, store: StudioStore, projectId: string, cardId: string, sessionId: string, bridge: AgentBrowserBridge, env: Record<string, string>, ran: AgentBrowserStep[];
  const page = { url: `${HERE}/shop?key=1`, title: 'Shop', text: 'Text of the page', truncated: false, readAt: 'now', state: 'abcdef012345', elements: [], blocked: [] };
  const live = { run: vi.fn<LiveBrowser['run']>(), close: vi.fn<LiveBrowser['close']>() };
  const inspect = vi.fn(async (_origin: string, _path: string, _allowed: () => boolean): Promise<never> => { throw new Error('not here'); });
  const allow = (rights?: AgentBrowserRights, origin = HERE, enabled = true) => { setAgentBrowserPolicy(store, { projectId, enabled, origin, rights }); };
  const connect = () => { env = bridge.environment(sessionId); };
  const step = async (body: unknown, init: RequestInit = {}) => { const answer = await fetch(`${env.BRANCHLOOM_AGENT_BROWSER_URL}/step`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init,
    headers: { Authorization: `Bearer ${env.BRANCHLOOM_AGENT_BROWSER_TOKEN}`, 'content-type': 'application/json', ...init.headers } }); return { status: answer.status, body: await answer.json() as Record<string, unknown> }; };
  const log = () => agentBrowserSteps(store, cardId).map(({ action, path, name, typed, outcome }) => [action, path, name, typed, outcome]);
  const click = { action: 'click', state: 'abcdef012345', element: 1 }, type = { action: 'type', state: 'abcdef012345', element: 2, text: 'geheimer Text' };
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'browser-steps-')); store = new StudioStore(join(root, 'studio.sqlite'));
    projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Karte' }).id;
    const agent = store.saveAgent({ name: 'Synthetic CLI', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
    sessionId = store.createSession({ cardId, agentId: agent.id }).id;
    ran = []; live.close.mockReset(); live.run.mockReset().mockImplementation(async (_run, wish, allowed) => { expect(allowed()).toBe(true); ran.push(wish); return { page, name: wish.action === 'click' ? 'Kaufen' : wish.action === 'type' ? 'Name' : '' }; });
    bridge = new AgentBrowserBridge(store, inspect); bridge.setLiveBrowser(live); await bridge.start();
  });
  afterEach(() => { bridge.close(); store.close(); rmSync(root, { recursive: true, force: true }); });

  it('each need their own right, and opening a page needs only reading', async () => {
    const wishes: [keyof AgentBrowserRights, unknown][] = [['navigate', { action: 'navigate', path: '/account' }], ['reload', { action: 'reload' }], ['click', click], ['type', type]];
    for (const [right] of wishes) {
      allow(only({ [right]: true })); connect();
      for (const [needed, wish] of wishes) expect((await step(wish)).status, `${needed} with ${right}`).toBe(needed === right ? 200 : 403);
    }
    allow(only()); connect();
    expect(await step({ action: 'open', path: '/shop' })).toEqual({ status: 200, body: page });
    expect(ran.map(wish => wish.action)).toEqual(['navigate', 'reload', 'click', 'type', 'open']);
  });

  it('do nothing for a script, a foreign page, a wrong method or a body that is too long', async () => {
    allow(only({ click: true, type: true })); connect();
    expect((await step({ action: 'eval', script: 'alert(1)' })).status).toBe(400);
    expect((await step('{')).status).toBe(400);
    expect((await step({ ...type, text: 'a'.repeat(9000) })).status).toBe(400);
    expect((await step(click, { headers: { Origin: 'https://attacker.example' } })).status).toBe(403);
    expect((await step(click, { headers: { Authorization: 'Bearer nope' } })).status).toBe(401);
    expect((await fetch(`${env.BRANCHLOOM_AGENT_BROWSER_URL}/step`, { headers: { Authorization: `Bearer ${env.BRANCHLOOM_AGENT_BROWSER_TOKEN}` } })).status).toBe(405);
    expect(live.run).not.toHaveBeenCalled();
  });

  it('are written down without the typed text and without the query of the address', async () => {
    allow(only({ type: true, click: true })); connect();
    await step({ action: 'open', path: '/shop' }); await step(click); await step(type); await step({ action: 'reload' });
    live.run.mockRejectedValueOnce(new Error('The page has changed.')); expect(await step(click)).toEqual({ status: 409, body: { error: 'The page has changed.' } });
    expect(log()).toEqual([['open', '/shop', '', null, 'done'], ['click', '/shop', 'Kaufen', null, 'done'], ['type', '/shop', 'Name', 13, 'done'], ['reload', '', '', null, 'refused'], ['click', '', '', null, 'failed']]);
    live.run.mockResolvedValueOnce({ page: { ...page, blocked: ['GET https://cdn.example/a.js', `page ${HERE}/account`] }, name: 'Konto' }); await step(click);
    live.run.mockResolvedValueOnce({ page: { ...page, blocked: ['GET https://cdn.example/a.js'] }, name: 'Kaufen' }); await step(click);
    expect(log().slice(-2)).toEqual([['click', '/shop', 'Konto', null, 'held'], ['click', '/shop', 'Kaufen', null, 'done']]);
    expect(JSON.stringify(store.db.prepare('SELECT * FROM agent_browser_steps').all())).not.toMatch(/geheim|key=1/u);
  });

  it('give nothing back once the right is gone while the page still works', async () => {
    allow(only({ click: true })); connect();
    let go!: () => void; const wait = new Promise<void>(done => { go = done; });
    let begun!: () => void; const started = new Promise<void>(done => { begun = done; });
    let still: (() => boolean) | undefined;
    live.run.mockImplementationOnce(async (_run, _wish, allowed) => { still = allowed; begun(); await wait; return { page, name: 'Kaufen' }; });
    const pending = step(click); await started;
    expect(still!()).toBe(true);
    expect((await step({ action: 'open', path: '/' })).status).toBe(409);
    allow(only({ navigate: true })); expect(still!()).toBe(false); go();
    const late = await pending;
    expect(late.status).toBe(409); expect(JSON.stringify(late.body)).not.toContain('Text of the page');
  });

  it('close their page when the right, the run or the service ends', async () => {
    allow(only({ click: true })); connect(); await step(click);
    live.close.mockClear(); bridge.revokeProject(projectId); expect(live.close).toHaveBeenLastCalledWith(sessionId);
    expect((await step(click)).status).toBe(401);
    connect(); live.close.mockClear(); bridge.revoke(sessionId); expect(live.close).toHaveBeenLastCalledWith(sessionId);
    connect(); live.close.mockClear(); bridge.close(); expect(live.close).toHaveBeenCalledWith();
  });

  it('end with the run, with another address and after sixty of them', async () => {
    allow(only({ click: true })); connect();
    for (let i = 0; i < 60; i++) expect((await step(click)).status).toBe(200);
    expect((await step(click)).status).toBe(409);
    connect(); allow(only({ click: true }), NEXT); expect((await step(click)).status).toBe(409);
    connect(); expect((await step(click)).status).toBe(200);
    store.finishSession(sessionId, 'stopped', null); expect((await step(click)).status).toBe(409);
  });

  it('never reach the preview of another card, neither by reading nor by steps', async () => {
    allow(only({ click: true })); connect();
    let owner: string | null = 'another-card'; bridge.setPreviewPorts(port => port === 41001 ? owner : null);
    expect((await step(click)).status).toBe(409); expect(live.run).not.toHaveBeenCalled();
    const read = await fetch(env.BRANCHLOOM_AGENT_BROWSER_URL!, { headers: { Authorization: `Bearer ${env.BRANCHLOOM_AGENT_BROWSER_TOKEN}` } });
    expect(await read.json()).toEqual({ error: 'This address belongs to the preview of another card.' });
    owner = cardId; expect((await step(click)).status).toBe(200);
  });

  it.each([['seen when the run started', true], ['started during the run', false]])('end with the preview of this card (%s), even if something else answers there later', async (_when, before) => {
    let owner: string | null = before ? cardId : null; bridge.setPreviewPorts(port => port === 41001 ? owner : null);
    allow(only({ click: true })); connect();
    owner = cardId; if (!before) expect((await step(click)).status).toBe(200);
    owner = null; live.run.mockClear();
    const answer = await step(click); expect(answer.status).toBe(409); expect(answer.body.error).toContain('has ended'); expect(live.run).not.toHaveBeenCalled();
    const read = await fetch(env.BRANCHLOOM_AGENT_BROWSER_URL!, { headers: { Authorization: `Bearer ${env.BRANCHLOOM_AGENT_BROWSER_TOKEN}` } });
    expect((await read.json() as { error: string }).error).toContain('has ended');
    owner = cardId; expect((await step(click)).status).toBe(200);
  });

  it('hand over nothing if the preview ends in the middle of a step', async () => {
    let owner: string | null = cardId; bridge.setPreviewPorts(port => port === 41001 ? owner : null);
    allow(only({ click: true })); connect();
    let during = true; live.run.mockImplementationOnce(async (_run, _wish, allowed) => { owner = null; during = allowed(); return { page, name: 'Kaufen' }; });
    expect((await step(click)).status).toBe(409); expect(during).toBe(false);
    // What the page showed last is gone as well.
    live.close.mockClear(); await step(click); expect(live.close).toHaveBeenCalledWith(sessionId);
    owner = cardId; inspect.mockImplementationOnce(async (_origin, _path, allowed) => { owner = null; during = allowed(); throw new Error('stopped'); }); during = true;
    await fetch(env.BRANCHLOOM_AGENT_BROWSER_URL!, { headers: { Authorization: `Bearer ${env.BRANCHLOOM_AGENT_BROWSER_TOKEN}` } }); expect(during).toBe(false);
  });

  it('are explained to the agent exactly as allowed', () => {
    allow(); expect(bridge.instructions(projectId)).toContain('cannot click');
    allow(only({ click: true, targets: [FONTS] }));
    const text = bridge.instructions(projectId);
    expect(text).toContain('"action":"click"'); expect(text).toContain(FONTS);
    expect(text).not.toMatch(/"action":"(?:type|navigate|reload)"/u);
    expect(text).toContain('Not allowed: navigate, reload, type');
  });
});
