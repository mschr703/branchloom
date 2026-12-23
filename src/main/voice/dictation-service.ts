import type { DictationLanguage } from '../../shared/dictation-language';
import { transcribeAudio, type VoiceRuntimeOptions } from './transcribe';

interface PowerEvents { on(event: 'lock-screen' | 'suspend', listener: () => void): unknown; removeListener(event: 'lock-screen' | 'suspend', listener: () => void): unknown }

/** Runs the local speech recognition for the window and ends it when nobody waits for the words any more. */
export class DictationService {
  private readonly running = new Set<{ id?: string; stop: AbortController }>();
  private readonly locked = (): void => { this.stopAll(); this.input.announce(); };

  constructor(private readonly input: { power: PowerEvents; announce: () => void; options?: VoiceRuntimeOptions }) {
    input.power.on('lock-screen', this.locked);
    input.power.on('suspend', this.locked);
  }

  async transcribe(audio: Uint8Array, language?: DictationLanguage, id?: string): Promise<string> {
    if (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || [...this.running].some(run => run.id === id))) {
      throw new Error('Die Kennung dieser Aufnahme ist ungültig.');
    }
    const run = { id, stop: new AbortController() };
    this.running.add(run);
    try { return await transcribeAudio(audio, { ...this.input.options, language, signal: run.stop.signal }); }
    finally { this.running.delete(run); }
  }

  cancel(id: string): void {
    for (const run of this.running) if (run.id !== undefined && run.id === id) run.stop.abort();
  }

  dispose(): void {
    this.input.power.removeListener('lock-screen', this.locked);
    this.input.power.removeListener('suspend', this.locked);
    this.stopAll();
  }

  private stopAll(): void { for (const run of this.running) run.stop.abort(); }
}
