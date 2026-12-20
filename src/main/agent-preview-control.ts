import { createHash, randomUUID } from 'node:crypto';
import type { mountOfflineDocument } from './agent-preview-document';

import { maxOfflineDemoSteps, type BrowserOwner, type BrowserReceipt, type BrowserRun,
  type OfflineAction, type OfflineDemo } from '../shared/agent-preview';

type DocumentView = ReturnType<ReturnType<typeof mountOfflineDocument>['observe']>;
export interface OfflineReader {
  observe(): Promise<DocumentView>;
  mark(keep: boolean): Promise<DocumentView>;
  restore(): Promise<DocumentView>;
  act(action: OfflineAction): Promise<DocumentView>;
  close(): void;
}
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const fingerprint = (page: DocumentView) => digest(JSON.stringify(page));
type Demo = Pick<OfflineDemo, 'state' | 'startY'> & {
  startHash: string;
  steps: { action: OfflineAction; summary: OfflineDemo['steps'][number]; after: string }[];
};
const denied = () => new Error('unavailable');
const maxSteps = 8;
const maxAge = 5 * 60_000;

/** One instance per explicitly requested run. The caller derives the session from the bearer grant.
 * The renderer never receives the receipt nonce. No action may restore a prior generation. */
export class OfflineControl {
  private readonly reader: OfflineReader;
  private readonly run: BrowserRun;
  private readonly allowed: (run: BrowserRun) => boolean;
  private readonly checkText: (input: string) => void;
  private readonly save: (receipt: BrowserReceipt) => void;
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly expires = Date.now() + maxAge;
  private owner: BrowserOwner = 'review';
  private revision = 0;
  private working = false;
  private steps = 0;
  private page?: DocumentView;
  private demo?: Demo;
  private decision?: 'approved' | 'declined';
  private next?: { id: string; action: OfflineAction };
  private handoff?: { nonce: string; receipt: BrowserReceipt; note: string };

  constructor(run: BrowserRun, reader: OfflineReader, allowed: (run: BrowserRun) => boolean,
    checkText: (text: string) => void, save: (receipt: BrowserReceipt) => void) {
    this.run = { ...run };
    this.reader = reader;
    this.allowed = allowed;
    this.checkText = checkText;
    this.save = save;
    this.timer = setTimeout(() => {
      try { this.close('expired'); } catch { /* The reader is closed even when a receipt cannot be written. */ }
    }, maxAge);
    this.timer.unref();
  }

  private live(): void {
    if (this.owner === 'closed') throw denied();
    let allowed = false;
    try { allowed = this.allowed(this.run) === true; } catch { /* Missing records invalidate the view. */ }
    if (Date.now() >= this.expires || !allowed) {
      this.close('expired');
      throw denied();
    }
  }

  private check(owner: BrowserOwner, revision: number): void {
    this.live();
    if (this.working || this.owner !== owner || revision !== this.revision) throw denied();
  }

  private change(owner: BrowserOwner) {
    this.owner = owner;
    if (owner !== 'user') this.demo = undefined;
    this.next = undefined;
    this.revision++;
  }

  private view() {
    this.live();
    if (!this.page || this.working) throw denied();
    return { owner: this.owner, revision: this.revision, page: this.page,
      stepsLeft: maxSteps - this.steps, expires: this.expires };
  }

  /** Human-only state. The IPC caller must check the card and session together. */
  inspect() {
    const view = this.view();
    const demo = this.demo;
    return { ...view, proposal: this.next ?? null, ...(demo ? { demo: {
      state: demo.state, startY: demo.startY, steps: demo.steps.map(step => ({ ...step.summary })),
    } } : {}) };
  }

  async prepare() {
    this.check('review', 0);
    this.working = true;
    try {
      const observed = await this.reader.observe();
      this.live();
      this.page = observed;
      this.change('review');
    } catch (reason) { this.close(); throw reason; }
    finally { this.working = false; }
    return this.inspect();
  }

  /** The user has reviewed exactly these labels and the scroll position. */
  allow(revision: number) {
    this.check('review', revision);
    this.checkText(JSON.stringify(this.view().page));
    this.change('agent');
    return this.inspect();
  }

  /** Never return the body, screenshots, control IDs from the original page or human notes here. */
  poll(sessionId: string) {
    if (sessionId !== this.run.sessionId) throw denied();
    this.live();
    if (this.owner !== 'agent' || this.working) return { state: this.owner };
    return { state: this.owner, ...this.view(), pending: Boolean(this.next), decision: this.decision };
  }

  private validateAction(request: unknown, page = this.view().page): OfflineAction {
    const action = request as Partial<{ kind: unknown; index: unknown }> | null;
    if (!action || typeof action !== 'object' || Array.isArray(action)) throw denied();
    if (Object.keys(action).length === 1) {
      if (action.kind === 'up' && page.y > 0) return { kind: 'up' };
      if (action.kind === 'down' && page.y + page.height < page.total) return { kind: 'down' };
    }
    if (action.kind === 'toggle' && Object.keys(action).length === 2 && typeof action.index === 'number' &&
        Number.isSafeInteger(action.index) && page.sections[action.index]?.visible)
      return { kind: 'toggle', index: action.index };
    throw denied();
  }

  /** The agent never executes a click. It requests one reviewed step. */
  propose(sessionId: string, revision: number, request: unknown) {
    if (sessionId !== this.run.sessionId) throw denied();
    this.check('agent', revision);
    if (this.next || this.steps >= maxSteps) throw denied();
    const action = this.validateAction(request);
    this.decision = undefined;
    this.next = { id: randomUUID(), action };
    this.steps++;
    this.revision++;
  }

  async decide(revision: number, id: string, approve: boolean) {
    this.check('agent', revision);
    const proposal = this.next;
    if (!proposal || id !== proposal.id) throw denied();
    this.change('agent');
    this.decision = approve === true ? 'approved' : 'declined';
    return approve === true ? this.perform(proposal.action) : this.inspect();
  }

  take(revision: number) {
    this.check('agent', revision);
    if (this.next) this.decision = 'declined';
    this.change('user');
    return this.inspect();
  }

  async navigate(revision: number, request: unknown) {
    this.check('user', revision);
    if (this.demo && (this.demo.state !== 'recording' || this.demo.steps.length >= maxOfflineDemoSteps)) throw denied();
    return this.perform(this.validateAction(request));
  }

  private confirmPage(page: DocumentView, expected: string) {
    this.live();
    if (fingerprint(page) !== expected) throw denied();
  }

  /** Only the controlling human can mark and replay. No coordinates or steps arrive with this command. */
  async demonstrate(revision: number, op: 'demo-start' | 'demo-discard' | 'demo-replay') {
    this.check('user', revision);
    const page = this.view().page;
    const demo = this.demo;
    if (op === 'demo-start' ? demo : !demo) throw denied();
    if (op === 'demo-replay' && (demo?.state !== 'recording' || !demo.steps.length)) throw denied();
    this.working = true;
    try {
      if (op === 'demo-replay' && demo) {
        this.confirmPage(await this.reader.observe(), demo.steps.at(-1)!.after);
        let expected = demo.startHash;
        this.confirmPage(await this.reader.restore(), expected);
        for (const step of demo.steps) {
          const before = await this.reader.observe();
          this.confirmPage(before, expected);
          const after = await this.reader.act(this.validateAction(step.action, before));
          this.confirmPage(after, step.after);
          expected = step.after;
        }
        const final = await this.reader.observe();
        this.confirmPage(final, expected);
        this.page = final;
        demo.state = 'matched';
      } else {
        const keep = op === 'demo-start';
        const startHash = fingerprint(page);
        this.confirmPage(await this.reader.mark(keep), startHash);
        this.demo = keep ? { state: 'recording', startHash, startY: page.y, steps: [] } : undefined;
      }
      this.revision++;
    } catch (reason) { this.close(); throw reason; }
    finally { this.working = false; }
    return this.inspect();
  }

  private async perform(action: OfflineAction) {
    const demo = this.demo;
    const before = this.view().page;
    this.working = true;
    try {
      if (demo) this.confirmPage(await this.reader.observe(), demo.steps.at(-1)?.after ?? demo.startHash);
      const after = await this.reader.act(action);
      this.live();
      if (demo) {
        if (action.kind === 'toggle') {
          const section = after.sections[action.index];
          if (!section || section.open === before.sections[action.index]?.open) throw denied();
          demo.steps.push({ action, summary: { ...action, open: section.open, y: after.y }, after: fingerprint(after) });
        } else {
          if (action.kind === 'up' ? after.y >= before.y : after.y <= before.y) throw denied();
          demo.steps.push({ action, summary: { ...action, y: after.y }, after: fingerprint(after) });
        }
      }
      this.page = after;
      this.revision++;
    } catch (reason) { this.close(); throw reason; }
    finally { this.working = false; }
    return this.inspect();
  }

  submit(revision: number, input: string) {
    this.check('user', revision);
    if (this.demo?.state === 'recording') throw denied();
    if (typeof input !== 'string' || input.length > 240 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(input)) throw denied();
    const note = input.trim();
    if (!note) throw denied();
    const page = this.view().page;
    const state = JSON.stringify(page);
    this.checkText(state);
    this.checkText(note);
    const receipt: BrowserReceipt = { handoffId: randomUUID(), sessionId: this.run.sessionId, cardId: this.run.cardId,
      previewId: this.run.previewId, cardRevision: this.run.revision, scrollY: page.y,
      opened: page.sections.filter(section => section.open).map(section => section.index),
      createdAt: new Date().toISOString(), state: 'pending', stateHash: digest(state), noteHash: digest(note) };
    this.save(receipt);
    this.handoff = { receipt, nonce: randomUUID(), note };
    this.change('pending');
    return this.inspect();
  }

  /** Called by the authenticated loopback client. Losing the response does not trigger a replay. */
  fetch(sessionId: string) {
    if (sessionId !== this.run.sessionId || !this.handoff) throw denied();
    this.check('pending', this.revision);
    const { note, nonce, receipt } = this.handoff;
    const { page } = this.view();
    this.save({ ...receipt, state: 'fetched' });
    this.handoff.note = '';
    this.change('fetched');
    return { note, nonce, page, handoffId: receipt.handoffId };
  }

  acknowledge(sessionId: string, nonce: string) {
    if (sessionId !== this.run.sessionId || !this.handoff || this.handoff.nonce !== nonce) throw denied();
    this.check('fetched', this.revision);
    this.save({ ...this.handoff.receipt, state: 'acknowledged' });
    this.handoff = undefined;
    this.change('agent');
  }

  close(reason: 'expired' | 'cancelled' = 'cancelled') {
    if (this.owner === 'closed') return;
    clearTimeout(this.timer);
    const receipt = this.handoff?.receipt;
    this.handoff = undefined;
    this.page = undefined;
    this.change('closed');
    try { this.reader.close(); }
    finally { if (receipt) this.save({ ...receipt, state: reason }); }
  }
}
