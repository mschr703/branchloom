import type { FeedbackMicrophone, FeedbackWindowAPI } from '../shared/feedback-round';
import { loudness, speechLevel, SpeechPieces } from '../shared/speech-pieces';
import { encodeWav, SPEECH_RATE } from '../shared/speech-wav';

const problems: Record<string, FeedbackMicrophone> = {
  NotAllowedError: 'denied', PermissionDeniedError: 'denied', SecurityError: 'denied',
  NotFoundError: 'missing', DevicesNotFoundError: 'missing', OverconstrainedError: 'missing',
  NotReadableError: 'inUse', TrackStartError: 'inUse', AbortError: 'inUse',
};
const LAST_WORDS_MS = 1_000;

/** Runs beside the page, so nothing it draws makes a gap in the sound. */
const worklet = `registerProcessor('ears', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.all = new Float32Array(${SPEECH_RATE / 10}); this.at = 0;
    this.port.onmessage = () => { this.port.postMessage(this.all.slice(0, this.at)); this.port.postMessage(null); this.at = 0; this.over = true; };
  }
  process([input]) {
    if (this.over) return false;
    const heard = input[0], count = heard ? heard.length : 128;
    for (let index = 0; index < count; index++) {
      this.all[this.at++] = heard ? heard[index] : 0;
      if (this.at === this.all.length) { this.port.postMessage(this.all.slice()); this.at = 0; }
    }
    return true;
  }
});`;

interface Ears { level(): number; /** Hands over the last words, then the microphone is off. */ close(): Promise<void> }

async function openEars(microphone: string, onPiece: (from: number, until: number, wav: Uint8Array) => void, onLost: () => void): Promise<Ears> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') throw Object.assign(new Error(), { problem: 'unavailable' });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: microphone ? { deviceId: { exact: microphone } } : true });
  const [track] = stream.getTracks(), sound = new AudioContext({ sampleRate: SPEECH_RATE }), off = () => { if (track) track.onended = null; stream.getTracks().forEach(each => each.stop()); void sound.close().catch(() => undefined); };
  try {
    const code = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
    try { await sound.audioWorklet.addModule(code); } finally { URL.revokeObjectURL(code); }
    await sound.resume();
    const source = sound.createMediaStreamSource(stream), ears = new AudioWorkletNode(sound, 'ears', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    const meter = sound.createAnalyser(), wave = new Float32Array(meter.fftSize = 512), perMs = SPEECH_RATE / 1_000;
    const pieces = new SpeechPieces(({ from, until, samples }) => onPiece(from / perMs, until / perMs, encodeWav(samples)));
    let silent!: () => void;
    const last = new Promise<void>(resolve => { silent = resolve; });
    ears.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => { if (data) pieces.push(data); else silent(); };
    source.connect(ears); source.connect(meter);
    if (track) track.onended = onLost;
    return {
      level: () => { meter.getFloatTimeDomainData(wave); return speechLevel(loudness(wave)); },
      async close() {
        ears.port.postMessage('end');
        await Promise.race([last, new Promise(resolve => setTimeout(resolve, LAST_WORDS_MS))]);
        pieces.end();
        off();
      },
    };
  } catch (reason) { off(); throw reason; }
}

/** Opens and closes the microphone as the round asks for it. Only one thing happens at a time, so a quick break leaves nothing open. */
export class FeedbackEars {
  private wanted = false;
  private busy = false;
  private open: Ears | null = null;

  constructor(private readonly api: Pick<FeedbackWindowAPI, 'microphone' | 'piece'>, private readonly microphone: string) {}

  /** How loud it is right now, from 0 to 1. */
  level(): number { return this.wanted && this.open ? this.open.level() : 0; }

  listen(on: boolean): void {
    this.wanted = on;
    void this.follow();
  }

  private async follow(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.wanted !== (this.open !== null)) {
        if (this.wanted) {
          try { this.open = await openEars(this.microphone, (from, until, wav) => void this.api.piece(from, until, wav), () => void this.lost()); }
          catch (reason) {
            const { name = '', problem = problems[name] ?? 'failed' } = reason as { name?: string; problem?: FeedbackMicrophone };
            this.wanted = false;
            await this.api.microphone(problem === 'missing' && !this.microphone ? 'none' : problem);
            continue;
          }
          if (this.wanted) await this.api.microphone('open');
        } else {
          await this.shut();
          await this.api.microphone('closed');
        }
      }
    } finally { this.busy = false; }
  }

  private async shut(): Promise<void> {
    const { open } = this;
    await open?.close();
    this.open = null;
  }

  /** Somebody pulled the plug. */
  private async lost(): Promise<void> {
    if (this.busy || !this.open) return;
    this.busy = true;
    this.wanted = false;
    try { await this.shut(); await this.api.microphone('lost'); } finally { this.busy = false; }
    void this.follow();
  }
}
