import { SPEECH_RATE } from './speech-wav';

const WINDOW = SPEECH_RATE / 10;
/** Quieter than this is no speech, about -50 dB. */
const QUIET = 0.003;
/** Speech stands out from the room. The room is what the quietest tenth of the last seconds sounded like. */
const ABOVE_ROOM = 2.5, ROOM_WINDOWS = 80;
/** All in windows of a tenth of a second. */
const BEFORE = 3, PAUSE = 10, AFTER = 4, SHORTEST = 2, LONGEST = 250, LATEST_CUT = 80;

export interface SpeechPiece { /** First and last sample since the start. */ from: number; until: number; samples: Float32Array }

export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/** From 0 for silence to 1 for a loud voice, evenly for the ear. */
export const speechLevel = (volume: number): number => Math.min(1, Math.max(0, (20 * Math.log10(Math.max(volume, 1e-6)) + 52) / 38));

/** Cuts endless sound into pieces the speech model can take: each ends in a pause or, without one, at its quietest late moment. */
export class SpeechPieces {
  private rest: Float32Array = new Float32Array(0);
  private windows: { samples: Float32Array; volume: number }[] = [];
  private readonly room: number[] = [];
  /** Windows that have gone by before the first one in `windows`. */
  private gone = 0;
  private voiced = 0;
  private quiet = 0;

  constructor(private readonly onPiece: (piece: SpeechPiece) => void) {}

  push(samples: Float32Array): void {
    const all = new Float32Array(this.rest.length + samples.length);
    all.set(this.rest);
    all.set(samples, this.rest.length);
    let at = 0;
    for (; at + WINDOW <= all.length; at += WINDOW) this.listen(all.slice(at, at + WINDOW));
    this.rest = all.slice(at);
  }

  /** The microphone goes off. What was said until now still counts. */
  end(): void {
    if (this.rest.length) { this.listen(this.rest); this.rest = new Float32Array(0); }
    if (this.voiced >= SHORTEST) this.give(this.windows.length);
    this.drop(this.windows.length);
  }

  private listen(samples: Float32Array): void {
    const volume = loudness(samples);
    this.room.push(volume);
    if (this.room.length > ROOM_WINDOWS) this.room.shift();
    const floor = [...this.room].sort((a, b) => a - b)[Math.floor(this.room.length / 10)]!;
    // Somebody who talks from the first moment on leaves no quiet to compare with, so a loud room counts as a voice.
    const speaks = volume > QUIET && (volume > floor * ABOVE_ROOM || floor > 0.02 && volume > floor * 1.1 || this.room.length < 10 && volume > 0.02);
    this.windows.push({ samples, volume });
    if (speaks) { this.voiced++; this.quiet = 0; } else this.quiet++;
    if (!this.voiced) this.drop(this.windows.length - BEFORE);
    else if (this.quiet >= PAUSE) {
      if (this.voiced >= SHORTEST) this.give(this.windows.length - PAUSE + AFTER);
      this.drop(this.windows.length - BEFORE);
    } else if (this.windows.length >= LONGEST) {
      let cut = this.windows.length;
      for (let index = this.windows.length - 1; index >= this.windows.length - LATEST_CUT; index--)
        if (this.windows[index]!.volume < (this.windows[cut]?.volume ?? Infinity)) cut = index;
      this.give(cut);
      const left = this.windows.length - cut;
      this.drop(cut);
      // The sentence goes on.
      this.voiced = left; this.quiet = 0;
    }
  }

  private give(count: number): void {
    const chosen = this.windows.slice(0, count).map(window => window.samples);
    const samples = new Float32Array(chosen.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of chosen) { samples.set(part, at); at += part.length; }
    this.onPiece({ from: this.gone * WINDOW, until: this.gone * WINDOW + samples.length, samples });
  }

  private drop(count: number): void {
    if (count <= 0) return;
    this.windows.splice(0, count);
    this.gone += count;
    this.voiced = this.quiet = 0;
  }
}
