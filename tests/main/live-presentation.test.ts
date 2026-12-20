import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { LivePresentation } from '../../src/main/live-presentation';
import { repositoryHead, staticSnapshot } from '../../src/main/project-static-preview';
import { captureJointPage } from '../../src/main/team-joint-project-capture';
import type { FrameSource, LiveRequest, PreviewTarget } from '../../src/shared/live-presentation';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_TTL_MS, type LiveCommand, type LiveScope,
  type LiveStream } from '../../src/shared/team-live-preview';

vi.mock('../../src/main/project-static-preview', () => ({ repositoryHead: vi.fn(), staticSnapshot: vi.fn() }));
vi.mock('../../src/main/team-joint-project-capture', () => ({ captureJointPage: vi.fn() }));
vi.mock('../../src/main/team-live-image', () => ({
  livePicture: (bytes: Buffer) => 'rgb-' + bytes.toString(),
  livePng: (picture: string) => 'data:image/png;base64,' + Buffer.from(picture).toString('base64'),
}));

const commit = 'a'.repeat(40);
const target = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
const hosted = { ...target, hosted: true };
const windowSource = { kind: 'window', commit, id: randomUUID() } as const;
const checkout = { kind: 'checkout', commit, page: 'index.html', viewport: 'mobile' } as const;
const joint = { kind: 'joint', commit, page: 'index.html', viewport: 'desktop', fingerprint: 'b'.repeat(64),
  group: { workspaceId: target.workspaceId, projectId: target.projectId, memberId: target.expectedMemberId,
    groupId: randomUUID(), revision: 1 } } as const;
const png = 'data:image/png;base64,' + Buffer.from('local').toString('base64');
const frame = { kind: 'image', image: png, width: 390, height: 844, links: [], incomplete: false, clipped: false } as const;
const local = { ...joint, current: frame, base: { kind: 'image', image: 'data:image/png;base64,YmFzZQ==' } };
const start = (source: FrameSource, scope: PreviewTarget = target) =>
  ({ target: scope, source, action: 'start', confirmed: true } as const);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(repositoryHead).mockResolvedValue(commit);
  vi.mocked(staticSnapshot).mockResolvedValue({ files: new Map(['index.html', 'second.html', 'styles.css']
    .map(name => [name, { path: name, mime: name.endsWith('html') ? 'text/html' : 'text/css',
      bytes: Buffer.from('local'), sha256: '1'.repeat(64) }])), manifestSha256: '2'.repeat(64) });
  vi.mocked(captureJointPage).mockResolvedValue({ ...frame, links: [] });
});

function fixture() {
  let now = 0, canShare = true, stream: LiveStream | null = null;
  const account = { memberId: target.expectedMemberId, fingerprint: 'first-session' };
  const commands: LiveCommand[] = [];
  const checkoutSession = vi.fn(async (_id: string, expected?: typeof account) => {
    if (expected && expected.fingerprint !== account.fingerprint) throw Error(LIVE_DENIED);
    return { ...account };
  });
  const exchange = vi.fn(async (scope: LiveScope, command?: LiveCommand) => {
    if (command) {
      if (!canShare) throw Error(LIVE_DENIED);
      commands.push(command);
      if (command.action === 'stop') stream = null;
      if (command.action === 'start' || command.action === 'update') {
        stream = { streamId: command.action === 'start' ? randomUUID() : command.streamId, frameId: randomUUID(),
          commit: command.commit, presenterId: scope.expectedMemberId, presenterName: 'Owner', remainingMs: LIVE_TTL_MS };
      }
    }
    return { ...scope, owner: true, canShare, stream };
  });
  const capture = vi.fn(async (id: string, source: typeof windowSource) => {
    if (id !== target.projectId || source.id !== windowSource.id || source.commit !== commit) throw Error(LIVE_CHANGED);
    return Buffer.from('local');
  });
  const projectPreview = vi.fn().mockResolvedValue(local);
  const path = vi.fn(() => 'synthetic-checkout');
  const presentation = new LivePresentation({ livePreview: exchange } as never, { checkoutSession, livePreview: exchange } as never,
    { checkout: path } as never, { projectPreview } as never, capture, () => now);
  return { request: (input: LiveRequest) => presentation.request(input), presentation, capture, path, commands,
    projectPreview, exchange, account, checkoutSession, revoke() { canShare = false; }, advance(ms: number) { now += ms; },
    withdraw() { stream = null; } };
}

it('derives frames only from the verified host window and sends a heartbeat when its pixels do not change', async () => {
  const f = fixture();
  const first = await f.request(start(windowSource, hosted));
  expect(first.presenting).toBe(true);
  expect(first.stream!.picture).toMatch(/^data:image\/png;base64,/);
  const tick = { action: 'tick', target: hosted, streamId: first.stream!.streamId, source: windowSource } as const;
  f.advance(3000);
  await f.request(tick);
  f.advance(3000);
  f.capture.mockResolvedValueOnce(Buffer.from('second'));
  await f.request(tick);
  expect(f.commands).toEqual([{ action: 'start', commit, confirmed: true, picture: 'rgb-local' },
    { action: 'keep', streamId: tick.streamId }, { action: 'update', commit, streamId: tick.streamId, picture: 'rgb-second' }]);
  expect(f.checkoutSession).not.toHaveBeenCalled();
  expect((await f.request({ action: 'stop', target: hosted, streamId: tick.streamId })).presenting).toBe(false);
  await expect(f.request(tick)).rejects.toThrow(LIVE_CHANGED);
  expect(f.capture).toHaveBeenCalledTimes(3);
});

it('pins the stream, source, project and account across ticks and rejects a different signed-in session', async () => {
  const f = fixture();
  const first = await f.request(start(joint));
  const tick = { action: 'tick', target, source: joint, streamId: first.stream!.streamId } as const;
  for (const change of [{ streamId: randomUUID() }, { target: { ...target, projectId: randomUUID() } },
    { target: { ...target, workspaceId: randomUUID() } }, { target: { ...target, expectedMemberId: randomUUID() } },
    { source: checkout }, { source: { ...joint, fingerprint: 'c'.repeat(64) } },
    { source: { ...joint, group: { ...joint.group, revision: 2 } } }, { source: { ...joint, commit: 'e'.repeat(40) } }])
    await expect(f.request({ ...tick, ...change })).rejects.toThrow();
  f.account.fingerprint = 'replacement';
  await expect(f.request(tick)).rejects.toThrow(LIVE_DENIED);
  expect(f.projectPreview).toHaveBeenCalledTimes(1);
  expect(f.commands).toEqual([{ action: 'start', commit, confirmed: true, picture: 'rgb-local' }]);
});

it('rejects forged confirmation, unrecognized sources and mismatched hosted or team identifiers', async () => {
  const f = fixture();
  for (const input of [{ ...start(joint), confirmed: false }, { ...start(joint), confirmed: 'yes' },
    start(windowSource), start(checkout, hosted), start(joint, hosted),
    start({ ...windowSource, id: randomUUID() }, hosted), start({ ...windowSource, commit: 'e'.repeat(41) }, hosted),
    start({ ...joint, group: { ...joint.group, projectId: randomUUID() } }),
    start({ ...joint, group: { ...joint.group, memberId: randomUUID() } }),
    start({ ...joint, group: { ...joint.group, workspaceId: randomUUID() } }),
    { ...start(joint), source: { kind: 'url', commit, url: 'https://example.invalid/', picture: 'forged' } },
    { ...start(joint), action: 'update', streamId: randomUUID(), picture: 'forged' }])
    await expect(f.request(input as LiveRequest)).rejects.toThrow();
  expect(f.commands).toEqual([]);
  expect(f.projectPreview).not.toHaveBeenCalled();
  expect(captureJointPage).not.toHaveBeenCalled();
});

it('never publishes a missing capture, substituted joint source or renderer-supplied image', async () => {
  const f = fixture();
  f.capture.mockRejectedValueOnce(Error('capture failed'));
  await expect(f.request(start(windowSource, hosted))).rejects.toThrow('capture failed');
  for (const change of [{ current: { kind: 'failed' } }, { current: { kind: 'image', image: 'data:text/html;base64,QQ==' } },
    { commit: 'd'.repeat(40) }, { viewport: 'mobile' }, { page: 'different.html' }, { fingerprint: 'e'.repeat(64) }]) {
    f.projectPreview.mockResolvedValueOnce({ ...local, ...change });
    const request = { ...start(joint), picture: 'forged', path: 'untrusted', url: 'https://example.invalid/' };
    await expect(f.request(request)).rejects.toThrow();
  }
  expect(f.commands).toEqual([]);
});

it('uses only the bound checkout and existing HTML inventory, and rejects changed sources and revoked access', async () => {
  const f = fixture();
  const read = () => f.presentation.devicePage({ target, source: checkout });
  expect(await read()).toEqual({ source: checkout, image: png, pages: ['index.html', 'second.html'] });
  expect(repositoryHead).toHaveBeenCalledWith('synthetic-checkout');
  for (const page of ['../outside.html', 'styles.css', 'https://example.invalid/'])
    await expect(f.presentation.devicePage({ target, source: { ...checkout, page } })).rejects.toThrow(LIVE_CHANGED);
  expect(captureJointPage).toHaveBeenCalledTimes(1);
  f.path.mockReturnValueOnce('old');
  await expect(read()).rejects.toThrow(LIVE_CHANGED);
  vi.mocked(repositoryHead).mockResolvedValueOnce(commit).mockResolvedValueOnce('d'.repeat(40));
  await expect(read()).rejects.toThrow(LIVE_CHANGED);
  vi.mocked(captureJointPage).mockImplementationOnce(async () => { f.revoke(); return { ...frame, links: [] }; });
  await expect(read()).rejects.toThrow(LIVE_DENIED);
  await expect(f.request(start(checkout))).rejects.toThrow(LIVE_DENIED);
  expect(f.commands).toEqual([]);
});

it('expires a stale capture, rejects a late tick and never restarts after stop during capture', async () => {
  const f = fixture();
  f.capture.mockImplementationOnce(async () => { f.advance(LIVE_TTL_MS); return Buffer.from('stale'); });
  await expect(f.request(start(windowSource, hosted))).rejects.toThrow(LIVE_CHANGED);
  expect(f.commands).toEqual([]);
  const first = await f.request(start(windowSource, hosted));
  const tick = { action: 'tick', target: hosted, source: windowSource, streamId: first.stream!.streamId } as const;
  f.advance(LIVE_TTL_MS);
  await expect(f.request(tick)).rejects.toThrow(LIVE_CHANGED);
  expect((await f.request({ action: 'read', target: hosted })).presenting).toBe(false);
  f.withdraw();
  const fresh = await f.request(start(windowSource, hosted));
  const streamId = fresh.stream!.streamId;
  f.capture.mockImplementationOnce(async () => {
    await f.request({ action: 'stop', streamId, target: hosted });
    return Buffer.from('stopped');
  });
  await expect(f.request({ ...tick, streamId })).rejects.toThrow(LIVE_CHANGED);
  expect(f.commands.map(item => item.action)).toEqual(['start', 'start', 'stop']);
});

it('permits a new explicit start once a read confirms the previous stream was stopped elsewhere', async () => {
  const f = fixture();
  await f.request(start(windowSource, hosted));
  f.withdraw();
  expect((await f.request({ action: 'read', target: hosted })).presenting).toBe(false);
  expect((await f.request(start(windowSource, hosted))).presenting).toBe(true);
});
