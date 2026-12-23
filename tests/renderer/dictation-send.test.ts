// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDictation } from '../../src/renderer/dictation';
import { sendButton } from '../../src/renderer/dictation-chat';
import { registerTerminal } from '../../src/renderer/dictation-field';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { saveVoiceSettings, voiceSettings } from '../../src/renderer/voice-settings';
import { installMicrophone, prepareTranscription, removeMicrophone, speechSetup } from './fake-microphone';

let dictation: ReturnType<typeof createDictation>;
let detach: () => void;
let lock: () => void;
const transcribe = vi.fn();
const sent = vi.fn();
const settle = () => vi.advanceTimersByTimeAsync(0);
const key = (type: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent(type, { key: 'F8', code: 'F8', bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event); return event;
};
const field = (id = 'message') => document.getElementById(id) as HTMLTextAreaElement;
const button = () => document.querySelector<HTMLButtonElement>('[data-dictation-send]')!;
const phase = () => dictation.view().phase;
/** Holds the key for a second, lets go and waits until the words are there. */
async function speak() { key('keydown'); await settle(); await vi.advanceTimersByTimeAsync(1000); key('keyup'); await vi.advanceTimersByTimeAsync(250); }

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); resetAllShortcuts(); installMicrophone(); saveShortcut('dictate', ['F8']);
  transcribe.mockReset().mockResolvedValue('heute testen'); sent.mockReset();
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe, cancelTranscription: async () => undefined,
    onDeviceLocked: (callback: () => void) => { lock = callback; return () => undefined; } });
  document.body.innerHTML = '<label>Idee<textarea id="idea"></textarea></label><form><label>Nachricht<textarea id="message"></textarea></label>'
    + '<button type="submit" data-dictation-send="team" data-dictation-field="message">Senden</button></form><div class="xterm"><textarea id="term"></textarea></div>';
  document.querySelector('form')!.addEventListener('submit', event => { event.preventDefault(); sent(field().value); });
  dictation = createDictation(); detach = dictation.attach();
  saveVoiceSettings({ send: ['team'] });
  field().focus();
});
afterEach(() => { detach(); document.body.innerHTML = ''; resetAllShortcuts(); vi.useRealTimers(); removeMicrophone(); });

it('is off until the person chooses a chat, and reads only chats it knows', () => {
  localStorage.clear();
  expect(voiceSettings().send).toEqual([]);
  localStorage.setItem('branchloom:voice', JSON.stringify({ send: ['team', 'terminal', 7, 'team'] }));
  expect(voiceSettings().send).toEqual(['team']);
  localStorage.setItem('branchloom:voice', JSON.stringify({ send: 'team' }));
  expect(voiceSettings().send).toEqual([]);
});

it('shows the words for three seconds and then presses the button of the chat once', async () => {
  await speak();
  expect(field().value).toBe('heute testen');
  expect(phase()).toEqual({ kind: 'sending', chat: 'team' });
  await vi.advanceTimersByTimeAsync(2999);
  expect(sent).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(sent.mock.calls).toEqual([['heute testen']]);
  expect(phase()).toEqual({ kind: 'idle' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toHaveBeenCalledTimes(1);
});

it('sends nothing in a chat that was not chosen, and nothing in any other field', async () => {
  saveVoiceSettings({ send: ['private'] });
  await speak(); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('heute testen');
  saveVoiceSettings({ send: ['private', 'team'] });
  field('idea').focus(); await speak(); await vi.advanceTimersByTimeAsync(10_000);
  expect(field('idea').value).toBe('heute testen');
  expect(sent).not.toHaveBeenCalled();
});

it('never sends a terminal line, even if a page claimed the terminal were a chat', async () => {
  const typed = vi.fn();
  registerTerminal(field('term'), { label: () => 'Terminal', ready: () => true, insert: typed });
  document.body.prepend(document.querySelector('.xterm')!);
  button().dataset.dictationField = 'term';
  expect(sendButton(field('term'))).toBeNull();
  field('term').focus(); await speak(); await vi.advanceTimersByTimeAsync(10_000);
  dictation.insert(); await vi.advanceTimersByTimeAsync(10_000);
  expect(typed).toHaveBeenCalledTimes(1);
  expect(sent).not.toHaveBeenCalled();
});

it('leaves a message alone that the person had begun to type', async () => {
  field().value = 'Bitte'; field().setSelectionRange(5, 5);
  await speak(); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('Bitte heute testen');
  expect(sent).not.toHaveBeenCalled();
});

it('goes on with a second recording instead of sending the first one alone', async () => {
  await speak(); await vi.advanceTimersByTimeAsync(2000);
  transcribe.mockResolvedValue('und morgen');
  await speak();
  expect(sent).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  expect(sent.mock.calls).toEqual([['heute testen und morgen']]);
});

it.each([
  ['a typed key', () => key('keydown', { key: 'a', code: 'KeyA' }), false],
  ['Escape', () => key('keydown', { key: 'Escape', code: 'Escape' }), true],
  ['a click', () => { const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); field().dispatchEvent(event); return event; }, false],
  ['text from elsewhere', () => { field().value += ' x'; const event = new Event('input', { bubbles: true }); field().dispatchEvent(event); return event; }, false],
] as const)('stops for %s and keeps the text', async (_, act, taken) => {
  await speak(); await vi.advanceTimersByTimeAsync(1000);
  expect(act().defaultPrevented).toBe(taken);
  expect(phase()).toEqual({ kind: 'idle' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toContain('heute testen');
  expect(sent).not.toHaveBeenCalled();
});

it('stops when the field, the window or the computer is left', async () => {
  await speak(); field('idea').focus(); await vi.advanceTimersByTimeAsync(10_000);
  field().value = ''; field().focus();
  await speak(); window.dispatchEvent(new Event('blur')); await vi.advanceTimersByTimeAsync(10_000);
  field().value = '';
  await speak(); lock(); await vi.advanceTimersByTimeAsync(10_000);
  field().value = '';
  await speak(); dictation.cancel(); await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).not.toHaveBeenCalled();
});

it('stops for good when the caret leaves the field for a moment', async () => {
  await speak(); await vi.advanceTimersByTimeAsync(1000);
  field('idea').focus(); field().focus();
  expect(phase()).toEqual({ kind: 'idle' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).not.toHaveBeenCalled();
});

it('looks once more before it sends: another text or another window in front stops it', async () => {
  // The chat opened another conversation, which writes its draft into the field without an event.
  await speak(); field().value = 'Entwurf aus einem anderen Gespräch'; await vi.advanceTimersByTimeAsync(10_000);
  field().value = '';
  await speak(); vi.spyOn(document, 'hasFocus').mockReturnValue(false); await vi.advanceTimersByTimeAsync(10_000);
  expect(phase()).toEqual({ kind: 'idle' });
  expect(sent).not.toHaveBeenCalled();
});

it('sends nothing when the person went to another window while the words were being recognized', async () => {
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  await speak();
  const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  answer('heute testen'); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('heute testen');
  expect(phase()).toEqual({ kind: 'idle' });
  expect(sent).not.toHaveBeenCalled();
  focused.mockRestore();
});

it('sends nothing that was cut off by the window, by the limit or by a lost microphone', async () => {
  key('keydown'); await settle(); await vi.advanceTimersByTimeAsync(1000);
  window.dispatchEvent(new Event('blur')); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('heute testen');
  field().value = '';
  key('keydown'); await settle(); await vi.advanceTimersByTimeAsync(70_000); key('keyup'); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('heute testen');
  expect(sent).not.toHaveBeenCalled();
});

it('says that a chat did not take the message and keeps the text', async () => {
  button().disabled = true;
  await speak();
  expect(phase()).toEqual({ kind: 'note', note: 'notSent' });
  field().value = ''; button().disabled = false;
  await speak(); button().disabled = true; await vi.advanceTimersByTimeAsync(3000);
  expect(phase()).toEqual({ kind: 'note', note: 'notSent' });
  expect(field().value).toBe('heute testen');
  expect(sent).not.toHaveBeenCalled();
});

it('does not send what the chat takes for a command', async () => {
  // The private chat takes the name off its button as soon as the words would start the queue.
  field().addEventListener('input', () => { delete button().dataset.dictationSend; });
  transcribe.mockResolvedValue('arbeite drei Stunden weiter');
  await speak(); await vi.advanceTimersByTimeAsync(10_000);
  expect(field().value).toBe('arbeite drei Stunden weiter');
  expect(sent).not.toHaveBeenCalled();
});

it('uses the button that follows the field when a chat is open twice', async () => {
  const second = document.querySelector('form')!.cloneNode(true) as HTMLFormElement, again = vi.fn((event: Event) => event.preventDefault());
  second.addEventListener('submit', again); document.body.append(second);
  second.querySelector('textarea')!.focus();
  await speak(); await vi.advanceTimersByTimeAsync(3000);
  expect(again).toHaveBeenCalledTimes(1);
  expect(sent).not.toHaveBeenCalled();
});
