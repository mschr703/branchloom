import { isSpeechModelId, type SpeechModelId } from '../shared/speech-models';
import { dictationChats, type DictationChat } from './dictation-chat';

const KEY = 'branchloom:voice';

export interface VoiceSettings {
  /** How long the microphone stays on after the key is released, in milliseconds. Protects the last word. */
  tail: number;
  /** Device id of the chosen microphone, empty for the one the system prefers. */
  microphone: string;
  /** Which speech model to use when more than one is on this device. */
  model: SpeechModelId;
  /** The model may hear another language than the chosen one. */
  detect: boolean;
  /** The chats whose message is sent after dictation. Everywhere else the person sends. */
  send: readonly DictationChat[];
}
export const VOICE_TAILS = [0, 150, 250, 500, 1000] as const;
const standard: VoiceSettings = { tail: 250, microphone: '', model: 'whisper-base', detect: false, send: [] };
let unsaved: VoiceSettings | undefined;

/** Read when a recording starts, so a change applies to the next one without a restart. */
export function voiceSettings(): VoiceSettings {
  if (unsaved) return unsaved;
  try {
    const { tail, microphone, model, detect, send } = { ...JSON.parse(window.localStorage.getItem(KEY) ?? 'null') } as Record<string, unknown>;
    return { tail: VOICE_TAILS.find(step => step === tail) ?? standard.tail,
      microphone: typeof microphone === 'string' && microphone.length <= 500 ? microphone : standard.microphone,
      model: isSpeechModelId(model) ? model : standard.model,
      detect: detect === true,
      send: Array.isArray(send) ? dictationChats.filter(chat => send.includes(chat)) : standard.send };
  } catch { return standard; }
}

export function saveVoiceSettings(change: Partial<VoiceSettings>): void {
  const next = { ...voiceSettings(), ...change };
  try { window.localStorage.setItem(KEY, JSON.stringify(next)); unsaved = undefined; }
  catch { unsaved = next; /* Keep the choice for this session when browser storage is unavailable. */ }
}
