import { availableParallelism } from 'node:os';
import type { SpeechModelId } from '../../shared/speech-models';
import type { Hearing } from './speech-language';
import type { SpeechProcess, SpeechReply, StartSpeechProcess } from './speech-process';
import { hasSound } from './speech-sound';

export interface SpeechTarget extends Hearing { model: SpeechModelId; folder: string }
const IDLE_MS = 120_000, LIMIT_MS = 120_000;
const silent = () => new Error('Keine verständliche Sprache erkannt.');
const cancelled = () => new Error('Die Erkennung wurde abgebrochen.');

/** Keeps one speech model open for a while, so that the next recording does not wait for it. */
export class SpeechEngine {
  private process: SpeechProcess | null = null;
  private opened = '';
  private waiting: ((reply: SpeechReply | Error) => void) | null = null;
  /** A look at the words while the person is still speaking. */
  private early: Promise<string> | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly start: StartSpeechProcess) {}

  prepare(target: SpeechTarget): void {
    if (!this.waiting) this.open(target);
  }

  async recognize(samples: Float32Array, target: SpeechTarget, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw cancelled();
    if (!hasSound(samples)) throw silent();
    if (this.early) {
      const stop = (): void => this.stop();
      signal?.addEventListener('abort', stop, { once: true });
      await this.early.catch(() => undefined);
      signal?.removeEventListener('abort', stop);
    }
    const text = await this.ask(samples, target, signal);
    if (!text) throw silent();
    return text;
  }

  /** What was said so far. Null when there is nothing to tell: the finished recording comes first, and it also reports what is wrong. */
  async preview(samples: Float32Array, target: SpeechTarget, signal?: AbortSignal): Promise<string | null> {
    if (this.waiting) return null;
    if (!hasSound(samples)) return '';
    const early = this.early = this.ask(samples, target, signal);
    try { return await early; } catch { return null; } finally { if (this.early === early) this.early = null; }
  }

  private async ask(samples: Float32Array, target: SpeechTarget, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw cancelled();
    if (this.waiting) throw new Error('Es läuft schon eine Erkennung.');
    const process = this.open(target);
    clearTimeout(this.idle);
    const fail = (reason: Error) => () => { this.waiting?.(reason); this.stop(); };
    const cancel = fail(cancelled());
    const limit = setTimeout(fail(new Error('Die Erkennung hat das Zeitlimit von zwei Minuten erreicht.')), LIMIT_MS);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const reply = await new Promise<SpeechReply>((resolve, reject) => {
        this.waiting = result => { this.waiting = null; if (result instanceof Error) reject(result); else resolve(result); };
        process.send({ kind: 'recognize', samples, language: target.language, detect: target.detect });
      });
      if (reply.kind !== 'text') {
        this.stop();
        throw new Error('Das Sprachmodell lässt sich nicht verwenden. Entferne es unter Einstellungen > Spracheingabe und lade es neu.');
      }
      return reply.text.trim();
    } finally {
      clearTimeout(limit);
      signal?.removeEventListener('abort', cancel);
      this.rest();
    }
  }

  /** Also before a model is removed: Windows does not delete files that are in use. */
  stop(): void {
    clearTimeout(this.idle);
    const process = this.process;
    this.process = null;
    this.opened = '';
    this.waiting?.(new Error('Die Spracherkennung wurde beendet.'));
    process?.end();
  }

  private rest(): void {
    clearTimeout(this.idle);
    if (this.process) this.idle = setTimeout(() => this.stop(), IDLE_MS);
  }

  private open({ model, folder }: SpeechTarget): SpeechProcess {
    const wanted = JSON.stringify([model, folder]);
    if (this.process && this.opened === wanted) { this.rest(); return this.process; }
    this.stop();
    const process = this.process = this.start();
    this.opened = wanted;
    process.onReply(reply => { if (this.process === process) this.waiting?.(reply); });
    process.onExit(() => {
      if (this.process !== process) return;
      this.waiting?.(new Error('Die Spracherkennung wurde unerwartet beendet.'));
      this.stop();
    });
    process.send({ kind: 'open', model, folder, threads: Math.max(1, Math.min(4, availableParallelism() >> 1)) });
    this.rest();
    return process;
  }
}
