import type { SessionEvent } from '../shared/types';

/** For every piece of output the window draws the board anew, and a terminal program sends dozens of them a second. */
const PAUSE = 100;
/** For this long after a key, the terminal answers without waiting. */
const TYPING = 1_000;

/** Tells the window what happens in the runs. Output arrives ten times a second at most, for all runs together. */
export class OutputEvents {
  private readonly waiting = new Map<string, SessionEvent>();
  private pause: ReturnType<typeof setTimeout> | undefined;
  private typing = { sessionId: '', until: 0 };

  constructor(private readonly pass: (event: SessionEvent) => void) {}

  send(event: SessionEvent): void {
    if (event.type !== 'output') { this.release(event.sessionId); this.pass(event); return; }
    const before = this.waiting.get(event.sessionId)?.data ?? '';
    this.waiting.set(event.sessionId, { ...event, data: before + event.data });
    if (!this.pause || (event.sessionId === this.typing.sessionId && Date.now() < this.typing.until)) this.release(event.sessionId);
    this.wait();
  }

  /** A person pressed a key in this terminal. */
  typed(sessionId: string): void { this.typing = { sessionId, until: Date.now() + TYPING }; }

  /** The saved text of a run already holds what is still waiting here. If the window read it first, it would add that part twice. */
  release(sessionId?: string): void {
    for (const [id, event] of [...this.waiting]) if (sessionId === undefined || id === sessionId) {
      this.waiting.delete(id);
      this.pass(event);
    }
  }

  private wait(): void {
    this.pause ??= setTimeout(() => {
      this.pause = undefined;
      if (this.waiting.size) { this.release(); this.wait(); }
    }, PAUSE);
  }
}
