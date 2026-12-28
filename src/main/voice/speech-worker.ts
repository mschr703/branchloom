import { join } from 'node:path';
import type { SpeechModelId } from '../../shared/speech-models';
import { SPEECH_RATE } from '../../shared/speech-wav';
import { ArchiveDamagedError, installModel } from './speech-install';
import { chineseSpacing, hearSpeech, type Hearing } from './speech-language';
import type { SpeechReply, SpeechRequest } from './speech-process';
import { splitSpeech } from './speech-sound';

/** The few parts of sherpa-onnx-node in use. The package brings no TypeScript types. */
interface Recognizer {
  createStream(): { acceptWaveform(sound: { samples: Float32Array; sampleRate: number }): void };
  decode(stream: unknown): void;
  getResult(stream: unknown): { text: string; lang?: string };
  /** Changes the language without reading the model again. */
  setConfig(config: object): void;
}
/** Whisper hears 30 seconds at a time and needs a little room at the end. The Chinese model breaks somewhere above 40. */
const PART_SECONDS = 28;

let recognizer: Recognizer | null = null;
/** Null for a model that always hears the language by itself. */
let speak: ((language: string) => void) | null = null;
let chinese = false;

function open({ model, folder, threads }: Extract<SpeechRequest, { kind: 'open' }>): void {
  const { OfflineRecognizer } = require('sherpa-onnx-node') as { OfflineRecognizer: new (config: object) => Recognizer };
  const file = (name: string) => join(folder, name);
  // Without its type a transducer is read twice, which takes twice the time and more memory.
  const parts: Record<SpeechModelId, (language: string) => object> = {
    'whisper-base': language => ({ whisper: { encoder: file('base-encoder.int8.onnx'), decoder: file('base-decoder.int8.onnx'), language, task: 'transcribe', tailPaddings: -1 }, tokens: file('base-tokens.txt') }),
    'parakeet-v3': () => ({ transducer: { encoder: file('encoder.int8.onnx'), decoder: file('decoder.int8.onnx'), joiner: file('joiner.int8.onnx') }, tokens: file('tokens.txt'), modelType: 'nemo_transducer' }),
    'x-asr-zh-en': () => ({ transducer: { encoder: file('encoder-epoch-99-avg-1.int8.onnx'), decoder: file('decoder-epoch-99-avg-1.onnx'), joiner: file('joiner-epoch-99-avg-1.int8.onnx') }, tokens: file('tokens.txt'), modelType: 'transducer' }),
  };
  const config = (language: string) => ({ featConfig: { sampleRate: SPEECH_RATE, featureDim: 80 }, modelConfig: { numThreads: threads, provider: 'cpu', debug: 0, ...parts[model](language) } });
  let spoken = '';
  const opened = recognizer = new OfflineRecognizer(config(spoken));
  speak = model === 'whisper-base' ? language => { if (language !== spoken) opened.setConfig(config(spoken = language)); } : null;
  chinese = model === 'x-asr-zh-en';
}

function decode(samples: Float32Array, language: string): { text: string; lang?: string } {
  if (!recognizer) throw new Error('No model is open.');
  speak?.(language);
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: SPEECH_RATE });
  recognizer.decode(stream);
  return recognizer.getResult(stream);
}

function recognize(samples: Float32Array, hearing: Hearing): string {
  if (!speak && !chinese) return decode(samples, '').text;
  const text = splitSpeech(samples, PART_SECONDS).map(part => (speak ? hearSpeech(part, hearing, decode) : decode(part, '').text).trim()).filter(Boolean).join(' ');
  return chinese ? chineseSpacing(text) : text;
}

const parent = (process as { parentPort?: { on(event: 'message', listener: (event: { data: SpeechRequest }) => void): void; postMessage(reply: SpeechReply): void } }).parentPort;
const reply = (message: SpeechReply) => { if (parent) parent.postMessage(message); else process.send!(message); };

function handle(request: SpeechRequest): void {
  try {
    if (request.kind === 'open') open(request);
    else if (request.kind === 'recognize') reply({ kind: 'text', text: recognize(request.samples, request) });
    else {
      let shown = 0, previous: 'checking' | 'unpacking' | undefined;
      installModel(request.install, (step, done) => {
        if (step === previous && Date.now() - shown < 200) return;
        previous = step;
        shown = Date.now();
        reply({ kind: 'progress', step, done });
      });
      reply({ kind: 'installed' });
    }
  } catch (reason) {
    const problem = reason instanceof ArchiveDamagedError ? 'damaged' : (reason as { code?: unknown }).code === 'ENOSPC' ? 'space' : 'failed';
    reply({ kind: 'failed', problem, detail: reason instanceof Error ? reason.message.slice(0, 300) : '' });
  }
}

if (parent) parent.on('message', event => handle(event.data)); else process.on('message', handle);
