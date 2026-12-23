import { SPEECH_RATE } from '../../shared/speech-wav';

const WINDOW = SPEECH_RATE / 10;
/** Quieter than this is no speech, about -54 dB. */
const QUIET = 0.002;
/** Speech rises and falls. In half a second of it the loudest tenth was at least 1.25 times the quietest one, in even noise 1.05 times. */
const EVEN = 1.15;

function loudness(samples: Float32Array, from: number): number {
  const part = samples.subarray(from, from + WINDOW);
  return Math.sqrt(part.reduce((sum, sample) => sum + sample * sample, 0) / part.length);
}

/** Whisper invents words for silence and for a humming fan, so these never reach it. */
export function hasSound(samples: Float32Array): boolean {
  let quietest = Infinity, loudest = 0;
  for (let at = 0; at + WINDOW <= samples.length; at += WINDOW) {
    const volume = loudness(samples, at);
    quietest = Math.min(quietest, volume);
    loudest = Math.max(loudest, volume);
  }
  return loudest > QUIET && loudest > quietest * EVEN;
}

/** From the first to the last sound that is not far quieter than the loudest one. A held key records silence around the words. */
export function spokenSeconds(samples: Float32Array): number {
  const volumes = Array.from({ length: Math.floor(samples.length / WINDOW) }, (_, index) => loudness(samples, index * WINDOW));
  const heard = Math.max(QUIET, volumes.reduce((loudest, volume) => Math.max(loudest, volume), 0) / 10);
  const spoken = volumes.flatMap((volume, index) => volume > heard ? [index] : []);
  return spoken.length ? (spoken.at(-1)! - spoken[0]! + 1) * WINDOW / SPEECH_RATE : 0;
}

/** Whisper listens to 30 seconds at a time. Longer recordings are cut at the quietest point of the last ten seconds. */
export function splitSpeech(samples: Float32Array, seconds: number): Float32Array[] {
  const parts: Float32Array[] = [], limit = seconds * SPEECH_RATE;
  let from = 0;
  while (samples.length - from > limit) {
    let cut = from + limit, quietest = Infinity;
    for (let at = from + limit - WINDOW; at >= from + limit - 10 * SPEECH_RATE; at -= WINDOW) {
      const volume = loudness(samples, at);
      if (volume < quietest) { quietest = volume; cut = at + WINDOW / 2; }
    }
    parts.push(samples.subarray(from, cut));
    from = cut;
  }
  return [...parts, samples.subarray(from)];
}
