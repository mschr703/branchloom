import { join } from 'node:path';
import { SPEECH_RATE } from '../../shared/speech-wav';
import { installModel, ModelDamagedError } from './speech-install';
import type { SpeechReply, SpeechRequest } from './speech-process';
import { splitSpeech } from './speech-sound';

/** The few parts of sherpa-onnx-node in use. The package brings no TypeScript types. */
interface Recognizer {
  createStream(): { acceptWaveform(sound: { samples: Float32Array; sampleRate: number }): void };
  decode(stream: unknown): void;
  getResult(stream: unknown): { text: string };
}
/** Whisper hears 30 seconds at a time and needs a little room at the end. */
const WHISPER_SECONDS = 28;

let recognizer: Recognizer | null = null;
let longest = Infinity;

function open({ model, folder, language, threads }: Extract<SpeechRequest, { kind: 'open' }>): void {
  const { OfflineRecognizer } = require('sherpa-onnx-node') as { OfflineRecognizer: new (config: object) => Recognizer };
  const file = (name: string) => join(folder, name);
  const parts = model === 'whisper-base'
    ? { whisper: { encoder: file('base-encoder.int8.onnx'), decoder: file('base-decoder.int8.onnx'), language, task: 'transcribe', tailPaddings: -1 }, tokens: file('base-tokens.txt') }
    : { transducer: { encoder: file('encoder.int8.onnx'), decoder: file('decoder.int8.onnx'), joiner: file('joiner.int8.onnx') }, tokens: file('tokens.txt'), modelType: 'nemo_transducer' };
  recognizer = new OfflineRecognizer({ featConfig: { sampleRate: SPEECH_RATE, featureDim: 80 }, modelConfig: { ...parts, numThreads: threads, provider: 'cpu', debug: 0 } });
  longest = model === 'whisper-base' ? WHISPER_SECONDS : Infinity;
}

function recognize(samples: Float32Array): string {
  if (!recognizer) throw new Error('No model is open.');
  return splitSpeech(samples, longest).map(part => {
    const stream = recognizer!.createStream();
    stream.acceptWaveform({ samples: part, sampleRate: SPEECH_RATE });
    recognizer!.decode(stream);
    return recognizer!.getResult(stream).text.trim();
  }).filter(Boolean).join(' ');
}

const parent = (process as { parentPort?: { on(event: 'message', listener: (event: { data: SpeechRequest }) => void): void; postMessage(reply: SpeechReply): void } }).parentPort;
const reply = (message: SpeechReply) => { if (parent) parent.postMessage(message); else process.send!(message); };

function handle(request: SpeechRequest): void {
  try {
    if (request.kind === 'open') open(request);
    else if (request.kind === 'recognize') reply({ kind: 'text', text: recognize(request.samples) });
    else {
      let shown = 0;
      installModel(request.install, (step, done) => {
        if (Date.now() - shown < 200) return;
        shown = Date.now();
        reply({ kind: 'progress', step, done });
      });
      reply({ kind: 'installed' });
    }
  } catch (reason) {
    const problem = reason instanceof ModelDamagedError ? 'damaged' : (reason as { code?: unknown }).code === 'ENOSPC' ? 'space' : 'failed';
    reply({ kind: 'failed', problem, detail: reason instanceof Error ? reason.message.slice(0, 300) : '' });
  }
}

if (parent) parent.on('message', event => handle(event.data)); else process.on('message', handle);
