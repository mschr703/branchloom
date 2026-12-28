import { globalShortcut, nativeImage, powerMonitor, type BrowserWindow } from 'electron';
import { boundedPng } from './bounded-png';
import { FeedbackService, type FeedbackServiceParts } from './feedback-service';
import { FeedbackWindows } from './feedback-windows';
import type { startSpeech } from './voice/speech-app';
import { checkedWhiteboardPng } from './whiteboard-images';

/** Agents make larger pictures smaller anyway. */
const FOR_AGENTS = 1_568;

function shrink(path: string): { bytes: Buffer; type: 'jpg' } {
  const image = nativeImage.createFromPath(path), { width, height } = image.getSize();
  if (image.isEmpty()) throw new Error('Ein Bild der Feedback-Runde lässt sich nicht lesen.');
  const small = Math.max(width, height) > FOR_AGENTS ? image.resize(width >= height ? { width: FOR_AGENTS } : { height: FOR_AGENTS }) : image;
  return { bytes: small.toJPEG(85), type: 'jpg' };
}

/** The feedback round of the running app: its small windows, the key for the whole computer and the locks of the screen. */
export function startFeedback({ window, speech, tell, ...parts }: Pick<FeedbackServiceParts, 'store' | 'remote' | 'extensions' | 'studio' | 'boardChanged'> & {
  window: () => BrowserWindow | null; speech: Pick<ReturnType<typeof startSpeech>, 'dictation'>; tell: (channel: string) => void;
}): FeedbackService {
  const service: FeedbackService = new FeedbackService({ ...parts, shrink,
    readPng: source => { const bytes = boundedPng(source); return { bytes, type: 'png', ...checkedWhiteboardPng(bytes) }; },
    windows: (recorder, rounds) => new FeedbackWindows({
      bar: { microphone: state => recorder().microphone(state), piece: (from, until, sound) => recorder().piece(from, until, sound), photo: () => void recorder().photo(), pause: () => recorder().pause(),
        resume: () => recorder().resume(), finish: () => void recorder().finish(), lost: () => recorder().lost() },
      picture: id => rounds.pictureBytes(recorder().current()!.id, id), drawn: (id, bytes) => { rounds.draw(id, { bytes, type: 'png' }); tell('studio:feedback-round'); } }),
    hear: (sound, { language, model, detect }) => speech.dictation.transcribe(sound, language, undefined, model, detect),
    prepare: ({ language, model }) => speech.dictation.prepare(language, model),
    keys: { register: (accelerator, press) => { try { return globalShortcut.register(accelerator, press); } catch { return false; } }, unregister: accelerator => globalShortcut.unregister(accelerator) },
    changed: () => tell('studio:feedback-round'),
    show: () => { const app = window(); if (!app || app.isDestroyed()) return; if (app.isMinimized()) app.restore(); app.show(); app.focus(); } });
  const { recorder } = service, lock = () => recorder.lock(), unlock = () => recorder.unlocked();
  powerMonitor.on('lock-screen', lock); powerMonitor.on('suspend', lock);
  powerMonitor.on('unlock-screen', unlock); powerMonitor.on('resume', unlock);
  return service;
}
