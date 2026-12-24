import { net, powerMonitor, shell, utilityProcess } from 'electron';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { isSpeechModelId, speechModels, type SpeechModelId, type SpeechSetup } from '../../shared/speech-models';
import { DictationService } from './dictation-service';
import { SpeechEngine } from './speech-engine';
import { SpeechModels } from './speech-models';
import type { SpeechProcess, SpeechReply } from './speech-process';
import { earlierVoiceSetup } from './transcribe';

function modelFolder(): string {
  const chosen = process.env.BRANCHLOOM_SPEECH_MODELS;
  if (chosen && isAbsolute(chosen)) return chosen;
  return join(process.platform === 'win32' ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local') : join(homedir(), '.local', 'share'), 'JarvisStudio', 'speech-models');
}

/** Free bytes for this folder, which may not exist yet. */
function freeSpace(folder: string): number | null {
  for (let path = folder; ; path = dirname(path)) {
    try { const { bavail, bsize } = statfsSync(path); return bavail * bsize; } catch { if (dirname(path) === path) return null; }
  }
}

function startProcess(): SpeechProcess {
  const child = utilityProcess.fork(join(__dirname, 'speech-worker.js'), [], { serviceName: 'Branchloom Spracherkennung', stdio: 'ignore' });
  return { send: request => child.postMessage(request), onReply: listener => child.on('message', message => listener(message as SpeechReply)),
    onExit: listener => child.once('exit', () => listener()), end: () => void child.kill() };
}

/** The speech recognition of the running app: models, recognition and the locks of this computer. A test profile keeps its own models. */
export function startSpeech(tell: { locked: () => void; setup: (setup: SpeechSetup) => void }, folder = modelFolder()) {
  const space = () => freeSpace(folder);
  const engine = new SpeechEngine(startProcess);
  const known = (id: SpeechModelId) => { if (!isSpeechModelId(id)) throw new Error('Dieses Sprachmodell gibt es nicht.'); return id; };
  const setup = (): SpeechSetup => ({ models: models.list(), python: earlierVoiceSetup(), free: space(), folder });
  const models: SpeechModels = new SpeechModels({ folder, space, start: startProcess, fetch: (url, init) => net.fetch(url, init), release: () => engine.stop(), changed: () => tell.setup(setup()) });
  const dictation = new DictationService({ power: powerMonitor, announce: tell.locked, models, engine, pythonReady: earlierVoiceSetup });
  return {
    dictation, setup,
    load: (id: SpeechModelId) => models.load(known(id)),
    cancel: (id: SpeechModelId) => models.cancel(known(id)),
    remove: (id: SpeechModelId) => models.remove(known(id)),
    open: async (id: SpeechModelId, page: 'origin' | 'license') => { const { origin, license } = speechModels[known(id)]; await shell.openExternal(page === 'license' ? license.url : origin); },
    dispose: () => { dictation.dispose(); models.dispose(); },
  };
}
