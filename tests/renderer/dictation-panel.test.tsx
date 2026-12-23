// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Dictation } from '../../src/renderer/components/Dictation';
import { registerTerminal } from '../../src/renderer/dictation-field';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { saveVoiceSettings } from '../../src/renderer/voice-settings';
import { FakeRecorder, getUserMedia, installMicrophone, named, prepareTranscription, removeMicrophone, setup, speechSetup, track } from './fake-microphone';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const transcribe = vi.fn();
const panel = () => document.querySelector<HTMLElement>('[data-dictation-panel]');
const button = (name: string) => [...panel()!.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)!.includes(name))!;
const field = (id = 'one') => document.getElementById(id) as HTMLTextAreaElement;
const send = (type: string, init: KeyboardEventInit = {}) => act(async () => {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key: 'F8', code: 'F8', bubbles: true, cancelable: true, ...init }));
  await vi.advanceTimersByTimeAsync(0);
});
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const focus = (element: HTMLElement) => act(async () => { element.focus(); await vi.advanceTimersByTimeAsync(0); });

beforeEach(async () => {
  vi.useFakeTimers(); localStorage.clear(); resetAllShortcuts(); installMicrophone(); saveShortcut('dictate', ['F8']);
  transcribe.mockReset().mockResolvedValue('heute testen');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe, cancelTranscription: async () => undefined, onDeviceLocked: () => () => undefined });
  document.body.innerHTML = '<label>Nachricht<textarea id="one"></textarea></label><label>Idee<textarea id="two"></textarea></label>'
    + '<dialog id="dialog"><label>Kommentar<textarea id="three"></textarea></label></dialog>';
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<Dictation language="de" />));
  field().focus();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; resetAllShortcuts(); vi.useRealTimers(); removeMicrophone(); });

it('shows nothing until the talk key is held', () => expect(panel()).toBeNull());

it('shows the state, the microphone and the time, and goes away with the words in place', async () => {
  await send('keydown');
  expect(panel()!.textContent).toContain('Aufnahme läuft');
  expect(panel()!.textContent).toContain('Synthetic microphone');
  expect(panel()!.textContent).toContain('0:00 / 1:00');
  await wait(12_000);
  expect(panel()!.textContent).toContain('0:12 / 1:00');
  expect(panel()!.querySelector('[role="status"]')!.textContent).not.toContain('0:12');
  await send('keyup'); await wait(250);
  expect(field().value).toBe('heute testen');
  expect(panel()).toBeNull();
});

it('shows words while the person speaks, with room for them from the start and without reading each change aloud', async () => {
  saveVoiceSettings({ model: 'parakeet-v3' }); speechSetup.mockResolvedValue(setup(['parakeet-v3']));
  const previewTranscription = vi.fn().mockResolvedValue({ text: 'heute', until: 0 });
  Object.assign(window.studio, { previewTranscription });
  const live = () => panel()!.querySelector('.dictation-live');
  await send('keydown');
  expect(live()!.textContent).toBe('Der Text erscheint hier, während du sprichst.');
  FakeRecorder.made.at(-1)!.hear(); await wait(1000);
  expect(live()!.textContent).toBe('heute');
  expect(live()!.closest('[role="status"], [aria-live]')).toBeNull();
  previewTranscription.mockResolvedValue(null); await wait(1000);
  expect(live()!.textContent).toBe('Der Text kommt nach dem Loslassen.');
  await send('keyup'); await wait(250);
  expect(panel()).toBeNull();
});

it('cancels with the button without taking the caret away', async () => {
  await send('keydown'); await wait(1000);
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  button('Aufnahme verwerfen').dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  await act(async () => button('Aufnahme verwerfen').click());
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(field());
  await send('keyup'); await wait(1000);
  expect(transcribe).not.toHaveBeenCalled();
});

it('offers waiting words with the name of the field they would go to', async () => {
  await send('keydown'); await wait(1000); await focus(field('two'));
  expect(panel()!.textContent).toContain('Das Textfeld hat gewechselt');
  const text = panel()!.querySelector('textarea')!;
  expect(text.value).toBe('heute testen');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'morgen testen');
    text.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await focus(text);
  expect(button('einsetzen').textContent).toBe('In „Idee“ einsetzen');
  await act(async () => button('einsetzen').click());
  expect(field('two').value).toBe('morgen testen');
  expect(document.activeElement).toBe(field('two'));
  expect(panel()).toBeNull();
});

it('discards and copies waiting words', async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await send('keydown'); await wait(1000); await focus(field('two'));
  await act(async () => button('Kopieren').click());
  expect(writeText).toHaveBeenCalledWith('heute testen');
  expect(button('Kopiert')).toBeTruthy();
  await act(async () => button('Verwerfen').click());
  expect(panel()).toBeNull();
  expect(field('two').value).toBe('');
  Reflect.deleteProperty(navigator, 'clipboard');
});

it('explains a refused microphone and closes on request', async () => {
  getUserMedia.mockRejectedValue(named('NotAllowedError'));
  await send('keydown');
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain('Datenschutzeinstellungen');
  await act(async () => button('Schließen').click());
  expect(panel()).toBeNull();
});

it('keeps the reason of a failed recognition', async () => {
  transcribe.mockRejectedValue(new Error("Error invoking remote method 'studio:transcribe': Error: Whisper-Modell fehlt."));
  await send('keydown'); await wait(1000); await send('keyup'); await wait(250);
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toBe('Der Text ließ sich nicht erkennen. Whisper-Modell fehlt.');
});

it('makes room for a field at the bottom of the window, such as the one of a chat', async () => {
  const at = (top: number, bottom: number) => { field().getBoundingClientRect = () => ({ top, bottom, left: 0, right: window.innerWidth }) as DOMRect; };
  at(100, 200); await send('keydown');
  expect(panel()!.dataset.place).toBe('bottom');
  await act(async () => button('Aufnahme verwerfen').click()); await send('keyup');
  at(window.innerHeight - 80, window.innerHeight - 20); await send('keydown');
  expect(panel()!.dataset.place).toBe('top');
});

it('moves into an open dialog, where nothing outside can be used', async () => {
  const dialog = document.getElementById('dialog') as HTMLDialogElement;
  dialog.setAttribute('open', '');
  await focus(field('three'));
  await send('keydown');
  expect(dialog.contains(panel())).toBe(true);
  await wait(1000); await focus(field('one'));
  dialog.removeAttribute('open');
  await act(async () => { dialog.dispatchEvent(new Event('close')); });
  expect(dialog.contains(panel())).toBe(false);
  expect(panel()!.querySelector('textarea')!.value).toBe('heute testen');
});

it('asks before words go into a terminal and says that Enter stays with the person', async () => {
  const typed = vi.fn(), screen = document.createElement('div');
  screen.className = 'xterm'; screen.innerHTML = '<textarea aria-label="Terminal input"></textarea>'; document.body.append(screen);
  // xterm keeps its text area outside the window. The terminal itself is what must stay in sight.
  const box = (top: number, bottom: number) => () => ({ top, bottom, left: 0, right: 1000, width: 1000, height: bottom - top }) as DOMRect;
  screen.getBoundingClientRect = box(100, window.innerHeight - 5); screen.firstElementChild!.getBoundingClientRect = box(-9999, -9999);
  registerTerminal(screen.firstElementChild as HTMLTextAreaElement, { label: () => 'Befehlsterminal', ready: () => true, insert: typed });
  await focus(screen.firstElementChild as HTMLElement);
  await send('keydown'); await wait(1000); expect(panel()!.dataset.place).toBe('top');
  await send('keyup'); await wait(250);
  expect(panel()!.textContent).toContain('Prüfe den Text');
  expect(panel()!.textContent).toContain('Enter drückst du selbst');
  expect(typed).not.toHaveBeenCalled();
  // The terminal keeps Tab, so the person would not get to the button with the keyboard.
  expect(document.activeElement).toBe(panel()!.querySelector('textarea'));
  await act(async () => button('In „Befehlsterminal“ einsetzen').click());
  expect(typed).toHaveBeenCalledWith('heute testen');
  expect(panel()).toBeNull(); expect(document.activeElement).toBe(screen.firstElementChild);
  await send('keydown'); await wait(1000); await send('keyup'); await wait(250);
  await act(async () => button('Verwerfen').click());
  expect(typed).toHaveBeenCalledTimes(1);
  expect(panel()).toBeNull(); expect(document.activeElement).toBe(screen.firstElementChild);
});

it('warns about a terminal also when the words were meant for a field', async () => {
  const screen = document.createElement('div');
  screen.className = 'xterm'; screen.innerHTML = '<textarea></textarea>'; document.body.append(screen);
  registerTerminal(screen.firstElementChild as HTMLTextAreaElement, { label: () => 'Befehlsterminal', ready: () => true, insert: vi.fn() });
  await send('keydown'); await wait(1000); await focus(field('two'));
  expect(panel()!.textContent).not.toContain('Enter');
  await focus(screen.firstElementChild as HTMLElement);
  expect(panel()!.textContent).toContain('Enter drückst du selbst');
  await send('keyup');
});

it('says that a chat is about to send, to whom, and lets the person stop it without losing the caret', async () => {
  saveVoiceSettings({ send: ['private', 'team'] });
  document.body.insertAdjacentHTML('beforeend', '<button id="send" data-dictation-send="team" data-dictation-field="one">Senden</button>');
  const sent = vi.fn(); document.getElementById('send')!.addEventListener('click', sent);
  field().focus(); await send('keydown'); await wait(1000); await send('keyup'); await wait(250);
  expect(panel()!.querySelector('[role="status"]')!.textContent).toBe('Wird gleich an das Team gesendet' + 'Jede Taste und jeder Klick hält das an.');
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  await act(async () => { button('Nicht senden').dispatchEvent(press); });
  expect(press.defaultPrevented).toBe(true);
  await act(async () => button('Nicht senden').click());
  expect(panel()).toBeNull();
  await wait(10_000);
  expect(field().value).toBe('heute testen');
  expect(document.activeElement).toBe(field());
  expect(sent).not.toHaveBeenCalled();
  document.getElementById('send')!.dataset.dictationSend = 'private'; field().value = '';
  await send('keydown'); await wait(1000); await send('keyup'); await wait(250);
  expect(panel()!.textContent).toContain('Wird gleich gesendet');
  await wait(3000);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(panel()).toBeNull();
});
