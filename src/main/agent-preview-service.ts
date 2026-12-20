import type { IncomingMessage } from 'node:http';
import type { PreviewCommand, PreviewStatus, PreviewImageRequest } from '../shared/agent-preview';
import { OfflineControl, type OfflineReader } from './agent-preview-control';
import type { BrowserReceipts } from './agent-preview-receipts';
import type { PreviewContext } from './agent-preview-scope';
import { previewRequest } from './agent-preview-protocol';
import { readOfflineSource } from './agent-preview-fetch';

type Scope = Pick<PreviewContext, 'cardId' | 'sessionId'>;
type Instance = Scope & { instanceId: string };
type Browser = OfflineReader & { image(): Promise<Buffer> };
type Slot = { context: PreviewContext; instanceId: string; abort: AbortController;
  control?: OfflineControl; reader?: Browser; timer?: NodeJS.Timeout; lastSeen: number };
interface Dependencies {
  resolve(sessionId: string, cardId: string): PreviewContext | null;
  verify(scope: PreviewContext): Promise<PreviewContext['source']>;
  open(html: string, current: () => boolean, onClosed: () => void): Promise<Browser>;
  checkText(input: string): void;
  receipts: Pick<BrowserReceipts, 'save' | 'latest'>;
}
const denied = () => new Error('unavailable');

/** One visible user panel controls one isolated preview. The CLI has no authority to open, grant or take one. */
export class PreviewControlService {
  private slot?: Slot;
  private closedSession?: string;
  private readonly dependencies: Dependencies;

  constructor(dependencies: Dependencies) { this.dependencies = dependencies; }

  owns(sessionId: string) { return this.slot?.context.sessionId === sessionId; }

  private current(slot: Slot) {
    if (this.slot !== slot || slot.abort.signal.aborted || Date.now() - slot.lastSeen > 20_000) return false;
    try {
      const current = this.dependencies.resolve(slot.context.sessionId, slot.context.cardId);
      return !!current && JSON.stringify(current) === JSON.stringify(slot.context);
    } catch { return false; }
  }

  private release(slot: Slot) {
    if (this.slot !== slot) return;
    this.slot = undefined;
    this.closedSession = slot.context.sessionId;
    if (slot.timer) clearInterval(slot.timer);
    slot.abort.abort();
    if (slot.control) slot.control.close('expired');
    else slot.reader?.close();
  }

  stopPreview(previewId: string) {
    if (this.slot?.context.previewId === previewId) this.release(this.slot);
  }

  revoke(sessionId?: string) {
    const active = this.slot;
    if (active && (!sessionId || active.context.sessionId === sessionId)) this.release(active);
  }

  private async prepare(input: Extract<PreviewCommand, { op: 'prepare' }>) {
    if (input.confirmed !== true || this.slot || !/^[a-zA-Z0-9-]{15,64}$/u.test(input.instanceId)) throw denied();
    const d = this.dependencies;
    const context = d.resolve(input.sessionId, input.cardId);
    if (!context || context.previewId !== input.previewId) throw denied();
    const slot: Slot = { context, instanceId: input.instanceId, abort: new AbortController(), lastSeen: Date.now() };
    this.slot = slot;
    this.closedSession = undefined;
    const current = () => this.current(slot);
    const cleanup = () => this.release(slot);
    slot.timer = setInterval(() => {
      if (!current()) {
        try { cleanup(); } catch { /* The lease was revoked before the failed receipt update. */ }
      }
    }, 2000);
    slot.timer.unref();
    try {
      const html = await readOfflineSource(context.source, () => d.verify(context), current, slot.abort.signal);
      const reader = await d.open(html, current, cleanup);
      if (!current()) { reader.close(); throw denied(); }
      slot.reader = reader;
      slot.control = new OfflineControl(context, reader, current, text => d.checkText(text), receipt => d.receipts.save(receipt));
      await slot.control.prepare();
      if (!current()) throw denied();
    } catch { cleanup(); throw denied(); }
  }

  private status({ sessionId, cardId }: Scope): PreviewStatus {
    const slot = this.slot;
    if (slot && !this.current(slot)) this.release(slot);
    const active = this.slot;
    const same = active?.context.sessionId === sessionId && active.context.cardId === cardId;
    if (active && same) active.lastSeen = Date.now();
    const context = this.dependencies.resolve(sessionId, cardId);
    return {
      available: Boolean(context && !active), previewId: context?.previewId ?? null,
      origin: context?.source.url ?? null, agentName: context?.agentName ?? null,
      active: active?.control && same ? { ...active.control.inspect(), instanceId: active.instanceId } : null,
      receipt: this.dependencies.receipts.latest(sessionId, cardId),
    };
  }

  private locate(input: Instance) {
    const slot = this.slot;
    if (!slot || slot.instanceId !== input.instanceId || slot.context.cardId !== input.cardId ||
        slot.context.sessionId !== input.sessionId || !this.current(slot)) throw denied();
    return slot;
  }

  async image(input: PreviewImageRequest): Promise<Buffer> {
    const slot = this.locate(input);
    if (!slot.reader || slot.control?.inspect().revision !== input.revision) throw denied();
    const image = await slot.reader.image();
    if (!this.current(slot) || slot.control?.inspect().revision !== input.revision) throw denied();
    return image;
  }

  async user(input: PreviewCommand): Promise<PreviewStatus> {
    if (!input || typeof input.sessionId !== 'string' || typeof input.cardId !== 'string') throw denied();
    if (input.op === 'status') return this.status(input);
    if (input.op === 'prepare') await this.prepare(input);
    else {
      const slot = this.locate(input);
      const control = slot.control;
      if (input.op === 'close') {
        try { control?.close('cancelled'); } finally { this.release(slot); }
      } else {
        if (!control || !Number.isSafeInteger(input.revision)) throw denied();
        if (input.op === 'approve' && input.confirmed === true) control.allow(input.revision);
        else if (input.op === 'take' && input.confirmed === true) control.take(input.revision);
        else if (input.op === 'decide' && typeof input.approved === 'boolean')
          await control.decide(input.revision, input.proposalId, input.approved);
        else if (input.op === 'move') await control.navigate(input.revision, input.action);
        else if ((input.op === 'demo-start' || input.op === 'demo-replay' || input.op === 'demo-discard') &&
            input.confirmed === true && Object.keys(input).sort().join(',') === 'cardId,confirmed,instanceId,op,revision,sessionId')
          await control.demonstrate(input.revision, input.op);
        else if (input.op === 'return' && input.confirmed === true) control.submit(input.revision, input.note);
        else throw denied();
        if (!this.current(slot)) throw denied();
      }
    }
    return this.status(input);
  }

  async receive(sessionId: string, request: IncomingMessage, grantValid: () => boolean) {
    const slot = this.slot;
    const current = () => slot && this.current(slot) && slot.context.sessionId === sessionId && grantValid()
      ? slot.control ?? null : null;
    const result = await previewRequest(request, sessionId, current, this.closedSession === sessionId ? 'closed' : 'waiting');
    if (!grantValid()) throw denied();
    return result;
  }
}
