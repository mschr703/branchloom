import { createHash } from 'node:crypto';
import type { TeamLocalService } from './team-local-service';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamMemberDevice } from './team-member-device';
import type { TeamJointService } from './team-joint-service';
import type { LiveCommand, LiveScope } from '../shared/team-live-preview';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_TTL_MS } from '../shared/team-live-preview';
import type { DevicePage, DevicePageRequest, FrameSource, LiveRequest, PreviewStatus, PreviewTarget } from '../shared/live-presentation';
import { livePicture, livePng } from './team-live-image';
import { repositoryHead, staticSnapshot } from './project-static-preview';
import { captureJointPage } from './team-joint-project-capture';

type Account = { memberId: string; fingerprint: string };
type Share = { frameId: string; pageKey?: string; root?: string; key: string; id: string; account?: Account; source: string; digest: string; expires: number; until: number };
const keyFor = (target: PreviewTarget) => JSON.stringify([target.workspaceId, target.projectId, target.expectedMemberId, !!target.hosted]);
const sourceKey = (s: FrameSource) => JSON.stringify([s.kind, s.commit, s.kind === 'window' ? s.id :
  s.kind === 'joint' ? [s.group.groupId, s.group.revision, s.fingerprint] : null]);
const png = (data: string) => {
  const prefix = 'data:image/png;base64,';
  if (!data.startsWith(prefix) || data.length > 5_600_000) throw Error(LIVE_CHANGED);
  return Buffer.from(data.slice(prefix.length), 'base64');
};

/** No renderer-provided pixels, file paths, URLs or screen IDs. Revalidate each source before publishing. */
export class LivePresentation {
  private share?: Share;
  private sending = false;
  constructor(private readonly local: TeamLocalService, private readonly remote: TeamRemoteClient,
    private readonly device: TeamMemberDevice, private readonly joint: TeamJointService,
    private readonly captureWindow: (projectId: string, source: Extract<FrameSource, { kind: 'window' }>) => Promise<Buffer>,
    private readonly clock = () => Date.now()) {}

  private exchange(target: PreviewTarget, command?: LiveCommand, account?: Account, frame?: string) {
    const { workspaceId, projectId, expectedMemberId } = target;
    if (!workspaceId || !projectId || !expectedMemberId) throw Error(LIVE_DENIED);
    const scope: LiveScope = { workspaceId, projectId, expectedMemberId };
    return target.hosted ? this.local.livePreview(scope, command, frame) :
      this.remote.livePreview(scope, command, account, frame);
  }

  async devicePage({ target, source }: DevicePageRequest): Promise<DevicePage> {
    if (target.hosted || (source && (source.kind !== 'checkout' || !['desktop', 'mobile'].includes(source.viewport)))) throw Error(LIVE_DENIED);
    const actor = await this.remote.checkoutSession(target.workspaceId);
    const known = this.share?.key === keyFor(target) ? this.share.frameId : undefined;
    if (actor.memberId !== target.expectedMemberId || !(await this.exchange(target, undefined, actor, known)).canShare) throw Error(LIVE_DENIED);
    const path = () => this.device.checkout(target.workspaceId, target.projectId, target.expectedMemberId);
    const root = path();
    if (!root) throw Error(LIVE_CHANGED);
    const commit = await repositoryHead(root);
    if (source && commit !== source.commit) throw Error(LIVE_CHANGED);
    const { files } = await staticSnapshot(root, commit);
    const pages = Array.from(files).filter(([, file]) => file.mime.startsWith('text/html')).map(([name]) => name);
    const page = source?.page ?? 'index.html', viewport = source?.viewport ?? 'desktop';
    if (!pages.includes(page)) throw Error(LIVE_CHANGED);
    const frame = await captureJointPage(files, page, viewport, false);
    if (frame.kind !== 'image' || path() !== root || await repositoryHead(root) !== commit) throw Error(LIVE_CHANGED);
    await this.remote.checkoutSession(target.workspaceId, actor);
    if (!(await this.exchange(target, undefined, actor, known)).canShare) throw Error(LIVE_DENIED);
    return { source: { kind: 'checkout', commit, page, viewport }, pages, image: frame.image };
  }

  private async capture(target: PreviewTarget, s: FrameSource) {
    if (target.hosted) {
      if (s.kind !== 'window') throw Error(LIVE_DENIED);
      return this.captureWindow(target.projectId, s);
    }
    if (s.kind === 'checkout') return png((await this.devicePage({ target, source: s })).image);
    if (s.kind !== 'joint' || s.group.projectId !== target.projectId || s.group.workspaceId !== target.workspaceId ||
      s.group.memberId !== target.expectedMemberId) throw Error(LIVE_DENIED);
    const result = await this.joint.projectPreview({ ...s.group, commit: s.commit, fingerprint: s.fingerprint,
      page: s.page, viewport: s.viewport, confirmed: true });
    if (result.current.kind !== 'image' || result.commit !== s.commit || result.page !== s.page ||
      result.viewport !== s.viewport || result.fingerprint !== s.fingerprint) throw Error(LIVE_CHANGED);
    return png(result.current.image);
  }

  async request(input: LiveRequest): Promise<PreviewStatus> {
    const { target } = input, key = keyFor(target);
    const previous = this.share;
    if (input.action === 'read') {
      const state = await this.exchange(target, undefined, undefined, input.knownFrameId);
      const stream = state.stream;
      if (this.share === previous && previous?.key === key && previous.id !== stream?.streamId) this.share = undefined;
      const presenting = !!stream && previous?.key === key && previous.id === stream.streamId &&
        previous.expires > this.clock() && previous.until > this.clock();
      return { ...state, presenting, stream: stream?.picture ? { ...stream, picture: livePng(stream.picture) } : stream };
    }
    if (input.action === 'stop') {
      if (previous?.key === key && previous.id === input.streamId) this.share = undefined;
      const state = await this.exchange(target, { action: 'stop', streamId: input.streamId });
      return { ...state, presenting: false };
    }
    const now = this.clock();
    if (this.sending || !input.source || typeof input.source.commit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.source.commit)) throw Error(LIVE_CHANGED);
    const source = sourceKey(input.source);
    if (input.action === 'start') {
      if (input.confirmed !== true || (previous && previous.expires > now && previous.until > now)) throw Error(LIVE_CHANGED);
    } else if (input.action !== 'tick' || !previous || previous.id !== input.streamId || previous.source !== source ||
      previous.key !== key || previous.expires <= now || previous.until <= now) throw Error(LIVE_CHANGED);
    this.sending = true;
    try {
      const account = target.hosted ? undefined : await this.remote.checkoutSession(target.workspaceId,
        input.action === 'tick' ? previous?.account : undefined);
      if (account && account.memberId !== target.expectedMemberId) throw Error(LIVE_DENIED);
      if (input.action === 'start') {
        const check = await this.exchange(target, undefined, account);
        if (!check.canShare || check.stream) throw Error(LIVE_DENIED);
      }
      const s = input.source;
      const root = s.kind === 'checkout' ? this.device.checkout(target.workspaceId, target.projectId, target.expectedMemberId) : undefined;
      if (s.kind === 'checkout' && !root) throw Error(LIVE_CHANGED);
      const pageKey = s.kind !== 'window' ? JSON.stringify([s.page, s.viewport]) : undefined;
      const reuse = input.action === 'tick' && pageKey && previous?.pageKey === pageKey;
      let picture: string | undefined;
      if (reuse && s.kind === 'checkout') {
        if (!root || root !== previous?.root || await repositoryHead(root) !== s.commit) throw Error(LIVE_CHANGED);
      } else if (reuse && s.kind === 'joint') {
        if (s.group.projectId !== target.projectId || s.group.workspaceId !== target.workspaceId ||
          s.group.memberId !== target.expectedMemberId) throw Error(LIVE_DENIED);
        await this.joint.validatePresentedProject({ ...s.group, commit: s.commit, fingerprint: s.fingerprint,
          page: s.page, viewport: s.viewport, confirmed: true });
      } else picture = livePicture(await this.capture(target, s));
      if (this.share !== previous || this.clock() - now >= LIVE_TTL_MS || (input.action === 'tick' &&
        (previous!.expires <= this.clock() || previous!.until <= this.clock()))) throw Error(LIVE_CHANGED);
      const digest = picture ? createHash('sha256').update(picture).digest('hex') : previous!.digest;
      const commit = input.source.commit;
      const state = await this.exchange(target, input.action === 'start' ? { action: 'start', confirmed: true, commit, picture: picture! }
        : previous?.digest === digest ? { action: 'keep', streamId: input.streamId }
        : { action: 'update', streamId: input.streamId, commit, picture: picture! }, account);
      if (!state.stream || state.stream.commit !== commit || this.share !== previous) throw Error(LIVE_CHANGED);
      this.share = { key, source, digest, pageKey, root: root ?? undefined, account, id: state.stream.streamId, frameId: state.stream.frameId,
        until: input.action === 'start' ? now + 30 * 60_000 : previous!.until, expires: this.clock() + state.stream.remainingMs };
      return { ...state, presenting: true, stream: picture ? { ...state.stream, picture: livePng(picture) } : state.stream };
    } finally { this.sending = false; }
  }
}
