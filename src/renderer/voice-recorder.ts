import { voiceSettings } from './voice-settings';

export const MAX_RECORDING_MS = 60_000;
const MAX_CLIP_BYTES = 8 * 1024 * 1024;

export type VoiceProblem = 'unavailable' | 'denied' | 'none' | 'missing' | 'inUse' | 'busy' | 'failed' | 'empty' | 'tooLarge';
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
  /** Turns the microphone off and hands over the clip. */
  finish(): Promise<Uint8Array>;
  /** Turns the microphone off and forgets what was said. */
  discard(): void;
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
  const { microphone } = voiceSettings();
  try {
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
        const clip = new Uint8Array(await new Blob(parts, { type: recorder.mimeType }).arrayBuffer());
        if (!parts.length || !clip.byteLength) throw new VoiceError('empty');
        if (clip.byteLength > MAX_CLIP_BYTES) throw new VoiceError('tooLarge');
        return clip;
      },
      discard() { recorder.ondataavailable = null; parts.length = 0; stop(); },
    };
  } catch (reason) {
    close();
    const problem = problems[(reason as { name?: string } | null)?.name ?? ''] ?? 'failed';
    throw new VoiceError(problem === 'missing' && !microphone ? 'none' : problem);
  }
}
