import { DEFAULT_DICTATION_LANGUAGE, isDictationLanguage, speechModelCode, type DictationLanguage } from '../../shared/dictation-language';
import { isSpeechModelId, speechModelFor, type SpeechModelId } from '../../shared/speech-models';
import { decodeWav, MAX_SPEECH_SECONDS, SPEECH_RATE } from '../../shared/speech-wav';
import type { SpeechEngine, SpeechTarget } from './speech-engine';
import type { SpeechModels } from './speech-models';
import { transcribeAudio, type VoiceRuntimeOptions } from './transcribe';

interface PowerEvents { on(event: 'lock-screen' | 'suspend', listener: () => void): unknown; removeListener(event: 'lock-screen' | 'suspend', listener: () => void): unknown }

/** Runs the local speech recognition for the window and ends it when nobody waits for the words any more. */
export class DictationService {
  private readonly running = new Set<{ id?: string; stop: AbortController }>();
  private readonly locked = (): void => { this.stopAll(); this.input.announce(); };

  constructor(private readonly input: { power: PowerEvents; announce: () => void; models: SpeechModels; engine: SpeechEngine;
    /** An earlier setup with Python stays in use until a model is downloaded. */
    pythonReady: () => boolean; options?: VoiceRuntimeOptions }) {
    input.power.on('lock-screen', this.locked);
    input.power.on('suspend', this.locked);
  }

  async transcribe(audio: Uint8Array, language: DictationLanguage = DEFAULT_DICTATION_LANGUAGE, id?: string, model?: SpeechModelId): Promise<string> {
    if (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || [...this.running].some(run => run.id === id))) {
      throw new Error('Die Kennung dieser Aufnahme ist ungültig.');
    }
    const run = { id, stop: new AbortController() };
    this.running.add(run);
    try { return await this.recognize(audio, language, model, run.stop.signal); }
    finally { this.running.delete(run); }
  }

  /** Called when a recording starts: opening the model takes a while, speaking does too. */
  prepare(language: DictationLanguage, model?: SpeechModelId): void {
    const target = this.target(language, model);
    if (target) this.input.engine.prepare(target);
  }

  cancel(id: string): void {
    for (const run of this.running) if (run.id !== undefined && run.id === id) run.stop.abort();
  }

  dispose(): void {
    this.input.power.removeListener('lock-screen', this.locked);
    this.input.power.removeListener('suspend', this.locked);
    this.stopAll();
    this.input.engine.stop();
  }

  private target(language: DictationLanguage, chosen?: SpeechModelId): SpeechTarget | null {
    if (!isDictationLanguage(language)) throw new Error('Diese Diktatsprache wird nicht unterstützt.');
    if (chosen !== undefined && !isSpeechModelId(chosen)) throw new Error('Dieses Sprachmodell gibt es nicht.');
    const model = speechModelFor(language, chosen, this.input.models.ready());
    // Parakeet hears the language by itself. Naming it would only open the model again after every change.
    return model && { model, folder: this.input.models.path(model), language: model === 'whisper-base' ? speechModelCode(language) : '' };
  }

  private recognize(audio: Uint8Array, language: DictationLanguage, model: SpeechModelId | undefined, signal: AbortSignal): Promise<string> {
    const target = this.target(language, model);
    if (!target) {
      if (!this.input.pythonReady()) throw new Error('Für diese Diktatsprache ist noch kein Sprachmodell geladen. Das geht unter Einstellungen > Spracheingabe.');
      return transcribeAudio(audio, { ...this.input.options, language, signal });
    }
    const samples = decodeWav(audio);
    if (!samples) throw new Error('Die Aufnahme hat ein unbekanntes Format.');
    if (samples.length < 0.2 * SPEECH_RATE || samples.length > MAX_SPEECH_SECONDS * SPEECH_RATE) throw new Error('Die Aufnahme muss zwischen 0,2 und 60 Sekunden dauern.');
    return this.input.engine.recognize(samples, target, signal);
  }

  private stopAll(): void { for (const run of this.running) run.stop.abort(); }
}
