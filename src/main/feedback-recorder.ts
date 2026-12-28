import type { Combo } from '../shared/shortcuts';
import { acceleratorOf, MAX_FEEDBACK_MS, MAX_FEEDBACK_PICTURES, type FeedbackBar, type FeedbackMicrophone, type FeedbackProblem, type FeedbackRound, type FeedbackScope,
  type FeedbackStart, type FeedbackVoice } from '../shared/feedback-round';
import type { FeedbackRounds, Shot } from './feedback-rounds';

const CLOSING_MS = 4_000, BUSY_MS = 1_000, TICK_MS = 5_000;
const microphoneProblems: readonly string[] = ['denied', 'none', 'missing', 'inUse', 'unavailable', 'failed', 'lost', 'locked'] satisfies FeedbackMicrophone[];

/** The small windows over the app of the person. */
export interface RoundWindows {
  open(bar: FeedbackBar): void;
  update(bar: FeedbackBar): void;
  /** Takes the screen under the pointer, without the windows of the round. */
  shoot(): Promise<Shot>;
  showPicture(id: string): void;
  /** The person draws right now, so no other picture may come in between. */
  drawing(): boolean;
  /** Saves what is drawn by now. */
  keepDrawing(): Promise<void>;
  close(): void;
}
export interface RoundParts {
  rounds: FeedbackRounds;
  windows: RoundWindows;
  hear(sound: Uint8Array, voice: FeedbackVoice): Promise<string>;
  prepare(voice: FeedbackVoice): void;
  keys: { register(accelerator: string, press: () => void): boolean; unregister(accelerator: string): void };
  /** Something changed that the app shows. */ changed(): void;
  /** The person is done, the windows are gone. */ over(): void;
  /** The round is over and all of its words are there. */ ended(id: string): void;
  now?: () => number;
}

type Live = { id: string; scope: FeedbackScope; state: Exclude<FeedbackRound['state'], 'ended'>; spokenMs: number; since: number | null; pictures: number; problem?: FeedbackProblem;
  start: FeedbackStart; accelerators: string[]; keys: Combo[]; /** Where the sound of the open microphone begins in the round. */ offset: number;
  /** The bar still hands over the last words before a break. */ closing: boolean; tick: NodeJS.Timeout };
type Sound = { round: string; piece: number; sound: Uint8Array; voice: FeedbackVoice; tries: number };

/** One round at a time: there is one microphone and one person. */
export class FeedbackRecorder {
  private live: Live | null = null;
  private readonly sounds: Sound[] = [];
  private disposed = false;
  private hearing = false;
  private shooting = false;
  private locked = false;
  private closed: (() => void) | null = null;
  private readonly now: () => number;

  constructor(private readonly parts: RoundParts) { this.now = parts.now ?? Date.now; }

  /** The round that is being recorded, in whatever project. */
  current(): Pick<Live, 'id' | 'scope' | 'state' | 'spokenMs' | 'since' | 'problem'> | null { return this.live; }

  start(scope: FeedbackScope, start: FeedbackStart): void {
    if (this.disposed) throw new Error('Die Aufnahme wurde beendet.');
    if (this.live) throw new Error('Es läuft schon eine Feedback-Runde.');
    const { rounds, windows, keys } = this.parts, before = rounds.find(scope);
    if (before?.plan?.written) throw new Error('In diesem Projekt liegt noch eine Feedback-Runde.');
    if (before && rounds.creating(before.id)) throw new Error('Aus dieser Feedback-Runde entstehen gerade Karten.');
    if (before) rounds.again(before.id, start);
    const id = before?.id ?? rounds.begin(scope, start);
    const live: Live = this.live = { id, scope, state: 'starting', spokenMs: before?.spokenMs ?? 0, since: null, pictures: before?.pictures.length ?? 0, start, accelerators: [], keys: [],
      offset: before?.spokenMs ?? 0, closing: false, tick: setInterval(() => this.keep(), TICK_MS) };
    live.tick.unref?.();
    // Another program may own the key. Then the bar does not promise it.
    for (const combo of start.keys) {
      const accelerator = acceleratorOf(combo);
      if (accelerator && keys.register(accelerator, () => void this.photo())) { live.accelerators.push(accelerator); live.keys.push(combo); }
    }
    this.parts.prepare(start.voice);
    windows.open(this.bar(live));
    this.parts.changed();
  }

  bar({ state, spokenMs, since, pictures, problem, keys, start }: Live): FeedbackBar {
    return { state, spokenMs, since, pictures, ...(problem && { problem }), photoKeys: keys, microphone: start.voice.microphone, language: start.language, look: start.look };
  }

  /** The time in the round, without breaks. */
  private at(live: Live): number { return live.spokenMs + (live.since === null ? 0 : Math.max(0, this.now() - live.since)); }

  private show(): void {
    if (this.live) this.parts.windows.update(this.bar(this.live));
    this.parts.changed();
  }

  /** So that a crash does not take the time with it. Without its project the round is over. */
  private keep(): void {
    const { live } = this;
    if (!live) return;
    const spoken = this.at(live);
    if (!this.parts.rounds.spoken(live.id, spoken)) { this.stop(live); this.parts.changed(); return; }
    if (spoken >= MAX_FEEDBACK_MS && live.state === 'recording') { live.problem = 'tooLong'; this.pause(); }
  }

  microphone(state: 'open' | 'closed' | FeedbackMicrophone): void {
    const { live } = this;
    if (!live) return;
    if (state === 'open') {
      if (live.state !== 'starting') return;
      live.state = 'recording'; live.since = this.now(); live.offset = live.spokenMs; delete live.problem;
    } else {
      live.spokenMs = this.at(live); live.since = null; live.closing = false;
      if (microphoneProblems.includes(state)) { live.problem = state as FeedbackMicrophone; if (live.state !== 'finishing') live.state = 'paused'; }
      this.closed?.();
      this.keep();
    }
    this.show();
  }

  piece(from: number, until: number, sound: Uint8Array): void {
    this.keep();
    const { live } = this;
    if (!live) return;
    this.sounds.push({ round: live.id, piece: this.parts.rounds.addPiece(live.id, live.offset + from, live.offset + until), sound, voice: live.start.voice, tries: 0 });
    void this.listen();
    this.parts.changed();
  }

  /** One piece after the other. What was said is only given up when the model fails twice on it. */
  private async listen(): Promise<void> {
    if (this.hearing || this.locked) return;
    this.hearing = true;
    try {
      for (let next = this.sounds[0]; next && !this.locked; next = this.sounds[0]) {
        const { rounds } = this.parts;
        try {
          const text = (await this.parts.hear(next.sound, next.voice)).trim();
          if (this.disposed) return;
          if (text) rounds.hear(next.piece, text); else rounds.forget(next.piece);
          this.written(next.round, true);
        } catch (reason) {
          // The sleeping computer stops the recognition. That is no fault of the sound.
          if (this.disposed || this.locked) return;
          const message = String((reason as Error)?.message);
          if (/Es läuft schon eine Erkennung/.test(message)) { await new Promise(resolve => setTimeout(resolve, BUSY_MS)); continue; }
          const wordless = /Keine verständliche Sprache/.test(message);
          this.written(next.round, wordless);
          if (wordless) rounds.forget(next.piece);
          else if (next.tries++ < 1) continue;
          else rounds.hear(next.piece, null);
        }
        this.sounds.shift();
        this.parts.changed();
      }
    } finally { this.hearing = false; }
    this.settle();
  }

  /** Whoever goes on talking has to see right away that nothing is written down. A microphone that is gone matters more. */
  private written(round: string, works: boolean): void {
    const { live } = this;
    if (live?.id !== round) return;
    if (works) { if (live.problem !== 'unwritten') return; delete live.problem; }
    else if (!live.problem || live.problem === 'picture' || live.problem === 'tooManyPictures') live.problem = 'unwritten';
    else return;
    this.show();
  }

  private readonly over = new Set<string>();
  private settle(): void {
    for (const id of this.over) if (!this.sounds.some(({ round }) => round === id)) { this.over.delete(id); this.parts.ended(id); }
  }

  async photo(): Promise<void> {
    const { live } = this, { rounds, windows } = this.parts;
    if (!live || this.shooting || live.state === 'finishing' || windows.drawing()) return;
    if (live.pictures >= MAX_FEEDBACK_PICTURES) { live.problem = 'tooManyPictures'; this.show(); return; }
    this.shooting = true;
    const at = this.at(live);
    try {
      const shot = await windows.shoot();
      if (this.live !== live) return;
      const id = rounds.addPicture(live.id, at, shot);
      live.pictures++;
      if (live.problem === 'picture') delete live.problem;
      windows.showPicture(id);
    } catch { if (this.live === live) live.problem = 'picture'; }
    finally { this.shooting = false; }
    this.show();
  }

  pause(): void {
    const { live } = this;
    if (!live || live.state !== 'recording' && live.state !== 'starting') return;
    live.closing ||= live.since !== null;
    live.spokenMs = this.at(live); live.since = null; live.state = 'paused';
    this.show();
  }

  resume(): void {
    const { live } = this;
    if (!live || live.state !== 'paused') return;
    this.unlocked();
    delete live.problem;
    // A round that reached its end stays as long as it is.
    if (live.spokenMs >= MAX_FEEDBACK_MS) live.problem = 'tooLong';
    else live.state = 'starting';
    this.show();
  }

  /** The screen is locked or the computer sleeps. Nobody records there, and nothing starts again by itself. */
  lock(): void {
    this.locked = true;
    if (!this.live) return;
    this.pause();
    this.live.problem = 'locked';
    this.show();
  }
  unlocked(): void {
    if (!this.locked) return;
    this.locked = false;
    void this.listen();
  }

  async finish(): Promise<void> {
    const { live } = this;
    if (!live || live.state === 'finishing') return;
    const open = live.since !== null || live.closing;
    live.state = 'finishing';
    // The bar hands over the last words first. A bar that no longer answers does not keep the round open.
    const closed = open && new Promise<void>(resolve => { const late = setTimeout(resolve, CLOSING_MS); this.closed = () => { clearTimeout(late); resolve(); }; });
    this.show();
    await Promise.all([closed, this.parts.windows.keepDrawing()]);
    this.closed = null;
    if (this.live !== live) return;
    live.spokenMs = this.at(live); live.since = null;
    this.stop(live);
    this.parts.rounds.end(live.id);
    this.over.add(live.id);
    this.parts.over();
    this.unlocked();
    this.parts.changed();
    if (!this.hearing) this.settle();
  }

  discard(id: string): void {
    if (this.live?.id === id) this.stop(this.live);
    this.over.delete(id);
    for (let index = this.sounds.length - 1; index >= 0; index--) if (this.sounds[index]!.round === id && !(index === 0 && this.hearing)) this.sounds.splice(index, 1);
    this.parts.rounds.discard(id);
    this.parts.changed();
  }

  private stop(live: Live): void {
    clearInterval(live.tick);
    this.parts.rounds.spoken(live.id, this.at(live));
    for (const accelerator of live.accelerators) this.parts.keys.unregister(accelerator);
    this.parts.windows.close();
    this.live = null;
  }

  /** The bar is gone although nobody ended the round, for example after a failure of its page. */
  lost(): void { if (this.live && this.live.state !== 'finishing') void this.finish(); }

  /** Closing the window can leave the app running. Let pending speech finish in that case. */
  stopRecording(): void {
    if (this.live) this.stop(this.live);
    this.closed?.();
    this.closed = null;
  }

  /** Before closing the store. Recovery handles any pieces that still lack a transcript. */
  dispose(): void {
    this.disposed = true;
    this.stopRecording();
    this.sounds.length = 0;
    this.over.clear();
  }
}
