import { speechModelFor } from '../shared/speech-models';
import { encodeWav, MAX_SPEECH_SECONDS, SPEECH_RATE } from '../shared/speech-wav';
import { dictationLanguage } from './dictation-language';
import { voiceSettings } from './voice-settings';

export const MAX_RECORDING_MS = MAX_SPEECH_SECONDS * 1000;
const MAX_CLIP_BYTES = 8 * 1024 * 1024;

export type VoiceProblem = 'unavailable' | 'denied' | 'none' | 'missing' | 'inUse' | 'busy' | 'failed' | 'empty' | 'tooLarge' | 'noModel';
export class VoiceError extends Error {
  constructor(readonly problem: VoiceProblem) { super(problem); }
}
const problems: Record<string, VoiceProblem> = {
  NotAllowedError: 'denied', PermissionDeniedError: 'denied', SecurityError: 'denied',
  NotFoundError: 'missing', DevicesNotFoundError: 'missing', OverconstrainedError: 'missing',
  NotReadableError: 'inUse', TrackStartError: 'inUse', AbortError: 'inUse',
};

export interface VoiceRecording {
  /** The name the system gives the microphone in use. Empty when it gives none. */
  microphone: string;
  startedAt: number;
  /** Turns the microphone off and hands over the clip as plain sound. */
  finish(): Promise<Uint8Array>;
  /** Turns the microphone off and forgets what was said. */
  discard(): void;
}

/** Whether anything on this device could turn the words into text. Speaking for nothing would be worse than a message first. */
async function canRecognize(): Promise<boolean> {
  try {
    const { models, python } = await window.studio.speechSetup();
    return python || speechModelFor(dictationLanguage(), voiceSettings().model, models.filter(model => model.status === 'ready').map(model => model.id)) !== null;
  } catch { return true; }
}

/** The browser records compressed sound. The speech model wants single numbers. */
async function plainSound(clip: ArrayBuffer): Promise<Uint8Array> {
  const decoded = await new OfflineAudioContext(1, 1, SPEECH_RATE).decodeAudioData(clip);
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  const samples = new Float32Array(Math.min(decoded.length, MAX_SPEECH_SECONDS * SPEECH_RATE));
  for (const channel of channels) for (let index = 0; index < samples.length; index++) samples[index]! += channel[index]! / channels.length;
  if (!samples.length) throw new VoiceError('empty');
  return encodeWav(samples);
}

/** The id lets the caller cancel the recognition. */
export function recognize(clip: Uint8Array, id: string): Promise<string> {
  const { model, detect } = voiceSettings();
  return window.studio.transcribe(clip, dictationLanguage(), id, model, detect);
}

/** One microphone, one recording. The card, the design request and the talk key share it. */
let taken = false;

/** Null when the person has already let go before the microphone was open. `onEnd` tells that the recording stopped by itself. */
export async function openMicrophone({ signal, onEnd }: {
  signal?: AbortSignal; onEnd: (reason: 'limit' | 'lost') => void;
}): Promise<VoiceRecording | null> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new VoiceError('unavailable');
  if (taken) throw new VoiceError('busy');
  taken = true;
  let mine = true;
  let stream: MediaStream | undefined;
  const close = () => {
    if (!mine) return;
    mine = taken = false;
    stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
  };
  const { microphone, model } = voiceSettings();
  try {
    if (!await canRecognize()) throw new VoiceError('noModel');
    if (signal?.aborted) { close(); return null; }
    stream = await navigator.mediaDevices.getUserMedia({ audio: microphone ? { deviceId: { exact: microphone } } : true });
    if (signal?.aborted) { close(); return null; }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(option => MediaRecorder.isTypeSupported(option));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const parts: Blob[] = [];
    let failed = false;
    let stopped!: () => void;
    const end = new Promise<void>(resolve => { stopped = resolve; });
    const stop = () => {
      clearTimeout(limit);
      if (recorder.state === 'inactive') stopped(); else recorder.stop();
      close();
    };
    recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
    recorder.onerror = () => { failed = true; stop(); onEnd('lost'); };
    recorder.onstop = stopped;
    recorder.start(250);
    void window.studio.prepareTranscription(dictationLanguage(), model).catch(() => undefined);
    const limit = setTimeout(() => { stop(); onEnd('limit'); }, MAX_RECORDING_MS);
    const [track] = stream.getTracks();
    if (track) track.onended = () => { stop(); onEnd('lost'); };
    return {
      microphone: track?.label ?? '',
      startedAt: Date.now(),
      async finish() {
        stop();
        await end;
        if (failed) throw new VoiceError('failed');
        const clip = await new Blob(parts, { type: recorder.mimeType }).arrayBuffer();
        if (!parts.length || !clip.byteLength) throw new VoiceError('empty');
        if (clip.byteLength > MAX_CLIP_BYTES) throw new VoiceError('tooLarge');
        try { return await plainSound(clip); }
        catch (reason) { throw reason instanceof VoiceError ? reason : new VoiceError('failed'); }
      },
      discard() { recorder.ondataavailable = null; parts.length = 0; stop(); },
    };
  } catch (reason) {
    close();
    if (reason instanceof VoiceError) throw reason;
    const problem = problems[(reason as { name?: string } | null)?.name ?? ''] ?? 'failed';
    throw new VoiceError(problem === 'missing' && !microphone ? 'none' : problem);
  }
}
