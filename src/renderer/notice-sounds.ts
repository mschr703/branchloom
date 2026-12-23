import type { EventNoticeSignal, NoticeSound } from '../shared/event-notices';

// Frequency in hertz, start and length in seconds, share of the volume.
const TONES: Record<Exclude<NoticeSound, 'off'>, Array<[number, number, number, number]>> = {
  bell: [[880, 0, .9, 1], [2640, 0, .35, .25]],
  drop: [[740, 0, .18, 1], [494, .13, .32, 1]],
  chord: [[523.25, 0, .5, .7], [659.25, .11, .5, .7], [783.99, .22, .7, .7]],
};
// Full volume stays below the level of a call or a video.
const LOUDEST = .22;

/** Made here, so there is no sound file to load. A missing output device never disturbs the app. */
export function playNoticeSound({ sound, volume }: EventNoticeSignal, Output: typeof AudioContext | undefined = globalThis.AudioContext): void {
  if (sound === 'off' || volume <= 0 || !Output) return;
  try {
    const output = new Output(), begin = output.currentTime;
    let last: OscillatorNode | undefined, end = 0;
    for (const [frequency, start, length, share] of TONES[sound]) {
      const tone = output.createOscillator(), level = output.createGain(), at = begin + start;
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(.0001, at);
      level.gain.linearRampToValueAtTime(LOUDEST * share * volume / 100, at + .012);
      level.gain.exponentialRampToValueAtTime(.0001, at + length);
      tone.connect(level).connect(output.destination);
      tone.start(at);
      tone.stop(at + length);
      if (start + length > end) { end = start + length; last = tone; }
    }
    if (last) last.onended = () => { void output.close(); };
  } catch { /* The event stays in the list. */ }
}
