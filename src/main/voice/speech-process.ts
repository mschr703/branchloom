import type { SpeechModelId } from '../../shared/speech-models';
import type { ModelInstall } from './speech-install';
import type { Hearing } from './speech-language';

export type SpeechRequest =
  | { kind: 'install'; install: ModelInstall }
  | { kind: 'open'; model: SpeechModelId; folder: string; threads: number }
  | { kind: 'recognize'; samples: Float32Array } & Hearing;
export type SpeechReply =
  | { kind: 'progress'; step: 'checking' | 'unpacking'; done: number }
  | { kind: 'installed' }
  | { kind: 'text'; text: string }
  | { kind: 'failed'; problem: 'damaged' | 'space' | 'failed'; detail: string };

/** Heavy work with the speech models stays outside the app's own process. Ending it frees the memory at once. */
export interface SpeechProcess {
  send(request: SpeechRequest): void;
  onReply(listener: (reply: SpeechReply) => void): void;
  onExit(listener: () => void): void;
  end(): void;
}
export type StartSpeechProcess = () => SpeechProcess;
