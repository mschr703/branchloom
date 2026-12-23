// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDictation } from '../../src/renderer/dictation';
import { registerTerminal } from '../../src/renderer/dictation-field';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { saveVoiceSettings } from '../../src/renderer/voice-settings';
import { FakeRecorder, getUserMedia, installMicrophone, named, prepareTranscription, removeMicrophone, speechSetup, stream, track } from './fake-microphone';

let dictation: ReturnType<typeof createDictation>;
let detach: () => void;
let lock: () => void;
const transcribe = vi.fn();
const cancelTranscription = vi.fn();
const settle = () => vi.advanceTimersByTimeAsync(0);
const press = (init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: 'F8', code: 'F8', bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event); return event;
};
const release = (init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keyup', { key: 'F8', code: 'F8', bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event); return event;
};
const field = (id = 'one') => document.getElementById(id) as HTMLTextAreaElement;
const phase = () => dictation.view().phase;
/** Holds the key for a second of speech and lets go. */
async function speak(ms = 1000) { press(); await settle(); await vi.advanceTimersByTimeAsync(ms); release(); }

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); resetAllShortcuts(); installMicrophone();
  saveShortcut('dictate', ['F8', 'Mouse4']);
  transcribe.mockReset().mockResolvedValue('heute testen'); cancelTranscription.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe, cancelTranscription, onDeviceLocked: (callback: () => void) => { lock = callback; return () => { lock = () => undefined; }; } });
  document.body.innerHTML = '<label>Nachricht<textarea id="one"></textarea></label><label>Idee<textarea id="two"></textarea></label>'
    + '<input id="pass" type="password"><button id="button">Senden</button><div class="xterm"><textarea id="term"></textarea></div>';
  dictation = createDictation(); detach = dictation.attach();
  field().focus();
});
afterEach(() => { detach(); document.body.innerHTML = ''; resetAllShortcuts(); vi.useRealTimers(); removeMicrophone(); });

it('records while the key is held and puts the words at the caret', async () => {
  field().value = 'Bitte prüfen'; field().setSelectionRange(5, 5);
  expect(press().defaultPrevented).toBe(true);
  expect(phase()).toEqual({ kind: 'opening' });
  await settle();
  expect(phase()).toMatchObject({ kind: 'recording', microphone: 'Synthetic microphone' });
  await vi.advanceTimersByTimeAsync(1000);
  release();
  await vi.advanceTimersByTimeAsync(249);
  expect(track.stop).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), 'de', expect.any(String), 'whisper-base', false);
  expect(field().value).toBe('Bitte heute testen prüfen');
  expect(phase()).toEqual({ kind: 'idle' });
});

it('does nothing at all without a talk key', async () => {
  resetAllShortcuts();
  expect(press().defaultPrevented).toBe(false);
  await settle();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('never submits the form it writes into', async () => {
  const submitted = vi.fn((event: Event) => event.preventDefault());
  document.body.innerHTML = '<form><input id="one"><button>Senden</button></form>';
  document.querySelector('form')!.addEventListener('submit', submitted);
  transcribe.mockResolvedValue('eins\nzwei');
  field().focus(); await speak(); await vi.advanceTimersByTimeAsync(300);
  expect(field().value).toBe('eins zwei');
  expect(submitted).not.toHaveBeenCalled();
});

it('follows the chosen run-on, and speaking on within it keeps the same recording', async () => {
  saveVoiceSettings({ tail: 500 });
  await speak(); await vi.advanceTimersByTimeAsync(400);
  press(); await vi.advanceTimersByTimeAsync(2000);
  expect(phase()).toMatchObject({ kind: 'recording' });
  expect(track.stop).not.toHaveBeenCalled();
  release(); await vi.advanceTimersByTimeAsync(500);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(transcribe).toHaveBeenCalledTimes(1);
});

it('keeps repeats of the held key out of the field until it is up, also after a modifier went first', async () => {
  saveShortcut('dictate', ['Mod+Shift+D']);
  const combo = { key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true };
  press(combo); await settle(); await vi.advanceTimersByTimeAsync(1000);
  expect(press({ ...combo, repeat: true }).defaultPrevented).toBe(true);
  release({ key: 'Shift', code: 'ShiftLeft', ctrlKey: true });
  await vi.advanceTimersByTimeAsync(250);
  expect(track.stop).toHaveBeenCalled();
  expect(press({ key: 'd', code: 'KeyD', repeat: true }).defaultPrevented).toBe(true);
  release({ key: 'd', code: 'KeyD' });
  expect(press({ key: 'd', code: 'KeyD' }).defaultPrevented).toBe(false);
});

it('works with a mouse button and leaves the caret where it is', async () => {
  const mouse = (type: string, button: number) => { const event = new MouseEvent(type, { button, bubbles: true, cancelable: true }); document.body.dispatchEvent(event); return event; };
  expect(mouse('mousedown', 0).defaultPrevented).toBe(false);
  expect(mouse('mousedown', 3).defaultPrevented).toBe(true);
  await settle(); await vi.advanceTimersByTimeAsync(1000);
  mouse('mouseup', 0);
  expect(phase()).toMatchObject({ kind: 'recording' });
  expect(mouse('mouseup', 3).defaultPrevented).toBe(true);
  await vi.advanceTimersByTimeAsync(250);
  expect(field().value).toBe('heute testen');
});

it('explains a tap that was too short and sends nothing to the speech model', async () => {
  await speak(100); await vi.advanceTimersByTimeAsync(300);
  expect(phase()).toEqual({ kind: 'note', note: 'short' });
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(transcribe).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000);
  expect(phase()).toEqual({ kind: 'idle' });
});

it('closes the microphone when the key is up before it was open', async () => {
  let open!: (value: unknown) => void;
  getUserMedia.mockReturnValue(new Promise(done => { open = done; }));
  press(); await settle(); release();
  expect(phase()).toEqual({ kind: 'note', note: 'short' });
  open(stream); await settle();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(phase()).toEqual({ kind: 'note', note: 'short' });
});

it.each([['pass', 'secret'], ['button', 'noField']])('starts no recording in #%s', async (id, note) => {
  document.getElementById(id)!.focus();
  press(); await settle();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(phase()).toEqual({ kind: 'note', note });
});

it('leaves every key to a terminal', async () => {
  document.getElementById('term')!.focus();
  expect(press().defaultPrevented).toBe(false);
  await settle();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(phase()).toEqual({ kind: 'idle' });
});

/** A terminal that takes input. What arrives there is typed into a real shell. */
function terminal(ready = true) {
  const typed = vi.fn(), state = { ready };
  registerTerminal(field('term'), { label: () => 'Befehlsterminal', ready: () => state.ready, insert: typed });
  field('term').focus();
  return { typed, state };
}

it('records in a terminal but waits for the person before anything gets there', async () => {
  const { typed } = terminal();
  transcribe.mockResolvedValue('git status');
  const passed = vi.fn(); field('term').addEventListener('keydown', passed); field('term').addEventListener('keyup', passed);
  await speak(); await vi.advanceTimersByTimeAsync(5000);
  expect(passed).not.toHaveBeenCalled();
  expect(typed).not.toHaveBeenCalled();
  expect(dictation.view()).toMatchObject({ held: { text: 'git status', reason: 'terminal' }, target: field('term') });
  dictation.insert();
  expect(typed).toHaveBeenCalledTimes(1);
  expect(typed).toHaveBeenCalledWith('git status');
  expect(document.activeElement).toBe(field('term'));
  expect(field('term').value).toBe('');
  expect(dictation.view().held).toBeNull();
});

it('takes every line break and control character out of the words for a terminal', async () => {
  const { typed } = terminal();
  transcribe.mockResolvedValue('eins\r\nzwei\u001b[201~\n');
  await speak(); await vi.advanceTimersByTimeAsync(250);
  dictation.edit(' ' + dictation.view().held!.text + '\n\u2028rm\r');
  dictation.insert();
  expect(typed.mock.calls[0]![0]).toMatch(/^ eins zwei \[201~ rm $/);
});

it('keeps the words when the terminal has ended in the meantime', async () => {
  const { typed, state } = terminal();
  await speak(); await vi.advanceTimersByTimeAsync(250);
  state.ready = false;
  dictation.insert();
  expect(typed).not.toHaveBeenCalled();
  expect(dictation.view().held).toEqual({ text: 'heute testen', reason: 'terminal' });
  field('one').focus(); dictation.insert();
  expect(field('one').value).toBe('heute testen');
});

it('leaves the key to a terminal that only shows output', async () => {
  terminal(false);
  expect(press().defaultPrevented).toBe(false); await settle();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('stops at once when the field changes and keeps the words for the person to place', async () => {
  press(); await settle(); await vi.advanceTimersByTimeAsync(1000);
  field('two').focus();
  expect(track.stop).toHaveBeenCalledTimes(1);
  await settle();
  expect(field('one').value + field('two').value).toBe('');
  expect(dictation.view().held).toEqual({ text: 'heute testen', reason: 'moved' });
  expect(dictation.view().target).toBe(field('two'));
  dictation.edit('morgen testen');
  field('one').focus();
  expect(dictation.view().target).toBe(field('one'));
  dictation.insert();
  expect(field('one').value).toBe('morgen testen');
  expect(dictation.view().held).toBeNull();
});

it('keeps the words when the field changes while they are being recognized', async () => {
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  await speak(); await vi.advanceTimersByTimeAsync(250);
  expect(phase()).toEqual({ kind: 'working', because: null });
  field('two').focus();
  answer('spät'); await settle();
  expect(field('two').value).toBe('');
  expect(dictation.view().held).toEqual({ text: 'spät', reason: 'moved' });
});

it('adds to words that are still waiting', async () => {
  press(); await settle(); await vi.advanceTimersByTimeAsync(500); field('two').focus(); await settle(); release();
  transcribe.mockResolvedValue('und mehr');
  press(); await settle(); await vi.advanceTimersByTimeAsync(500); field('one').focus(); await settle();
  expect(dictation.view().held!.text).toBe('heute testen und mehr');
});

it('keeps words that do not fit into the field', async () => {
  field().maxLength = 5;
  await speak(); await vi.advanceTimersByTimeAsync(250);
  expect(field().value).toBe('');
  expect(dictation.view().held).toEqual({ text: 'heute testen', reason: 'full' });
  dictation.insert();
  expect(dictation.view().held).toEqual({ text: 'heute testen', reason: 'full' });
  dictation.edit('heute'); dictation.insert();
  expect(field().value).toBe('heute');
});

it('turns the microphone off when the window loses the focus and still writes into the same field', async () => {
  press(); await settle(); await vi.advanceTimersByTimeAsync(1000);
  window.dispatchEvent(new Event('blur'));
  expect(track.stop).toHaveBeenCalledTimes(1);
  await settle();
  expect(field().value).toBe('heute testen');
  // The key went up in another window. The next press counts again.
  press(); await settle();
  expect(phase()).toMatchObject({ kind: 'recording' });
});

it('forgets the recording when the computer is locked, also while it is being recognized', async () => {
  press(); await settle(); await vi.advanceTimersByTimeAsync(1000);
  lock();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(phase()).toEqual({ kind: 'note', note: 'locked' });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(phase()).toEqual({ kind: 'note', note: 'locked' });
  expect(transcribe).not.toHaveBeenCalled();
  release();
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  await speak(); await vi.advanceTimersByTimeAsync(250);
  lock(); answer('geheim'); await settle();
  expect(field().value).toBe('');
  expect(dictation.view().held).toBeNull();
  expect(cancelTranscription).toHaveBeenCalledWith(transcribe.mock.calls[0]![2]);
});

it('cancels with Escape without closing anything else', async () => {
  const closed = vi.fn(); document.body.addEventListener('keydown', closed);
  press(); await settle(); await vi.advanceTimersByTimeAsync(1000); closed.mockClear();
  expect(press({ key: 'Escape', code: 'Escape' }).defaultPrevented).toBe(true);
  expect(closed).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(phase()).toEqual({ kind: 'idle' });
  release(); await vi.advanceTimersByTimeAsync(1000);
  expect(transcribe).not.toHaveBeenCalled();
  expect(press({ key: 'Escape', code: 'Escape' }).defaultPrevented).toBe(false);
  document.body.removeEventListener('keydown', closed);
});

it('ends at the limit, says why and keeps the words', async () => {
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  press(); await settle(); await vi.advanceTimersByTimeAsync(60_000);
  expect(phase()).toEqual({ kind: 'working', because: 'limit' });
  release(); answer('lange Rede'); await settle();
  expect(field().value).toBe('lange Rede');
});

it('shows why the microphone did not open and starts again on the next press', async () => {
  getUserMedia.mockRejectedValueOnce(named('NotAllowedError'));
  press(); await settle();
  expect(phase()).toEqual({ kind: 'failed', problem: 'denied', detail: '' });
  release();
  press(); await settle();
  expect(phase()).toMatchObject({ kind: 'recording' });
});

it('shows a failed recognition with its reason and writes nothing', async () => {
  transcribe.mockRejectedValue(new Error("Error invoking remote method 'studio:transcribe': Error: Whisper-Modell fehlt."));
  await speak(); await vi.advanceTimersByTimeAsync(250);
  expect(phase()).toEqual({ kind: 'failed', problem: 'recognition', detail: 'Whisper-Modell fehlt.' });
  expect(field().value).toBe('');
  dictation.dismiss();
  expect(phase()).toEqual({ kind: 'idle' });
});

it('ignores the key while words are still being recognized', async () => {
  transcribe.mockReturnValue(new Promise(() => undefined));
  await speak(); await vi.advanceTimersByTimeAsync(250);
  expect(press().defaultPrevented).toBe(true); await settle();
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(phase()).toEqual({ kind: 'working', because: null });
});

it('lets go of the microphone when the app takes the dictation away', async () => {
  press(); await settle(); await vi.advanceTimersByTimeAsync(1000);
  detach();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(FakeRecorder.made[0]!.state).toBe('inactive');
  await vi.advanceTimersByTimeAsync(1000);
  expect(transcribe).not.toHaveBeenCalled();
});
