import { isSpeechModelCode } from '../../shared/dictation-language';
import { spokenSeconds } from './speech-sound';

export interface Hearing {
  /** The code of the chosen language. */
  language: string;
  /** Whether the model may find out by itself that another language was spoken. */
  detect: boolean;
}
/** Measured with 255 synthetic clips in five languages: from one second on 3 of 199 were taken for another language, below it 7 of 56. */
const SURE_SECONDS = 1;

/** The Chinese model writes a space after each mark. Around words in Latin letters the spaces stay. */
export const chineseSpacing = (text: string): string =>
  text.replace(/(?<=[、。《》（），：；？！])\s+|(?<=\p{Script=Han})\s+(?=[\p{Script=Han}、。《》（），：；？！])/gu, '');

/** An empty language lets the model decide. All three wrong guesses from one second on were languages Branchloom does not offer. */
export function hearSpeech(samples: Float32Array, { language, detect }: Hearing, decode: (samples: Float32Array, language: string) => { text: string; lang?: string }): string {
  if (!detect || spokenSeconds(samples) < SURE_SECONDS) return decode(samples, language).text;
  const heard = decode(samples, '');
  return isSpeechModelCode(heard.lang) ? heard.text : decode(samples, language).text;
}
