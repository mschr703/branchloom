// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { findSettings } from '../../src/renderer/settings-search';
import { resetAllShortcuts, saveShortcut, shortcutKeys } from '../../src/renderer/shortcuts';
import { saveVoiceSettings, voiceSettings } from '../../src/renderer/voice-settings';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let devices: Array<{ kind: string; deviceId: string; label: string }>;
const media = Object.assign(new EventTarget(), { enumerateDevices: async () => devices, getUserMedia: vi.fn() });
const show = async (language: 'de' | 'en' = 'de') => act(async () => root.render(<ProjectSettingsView language={language} initialSection="voice" />));
const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)!.startsWith(name))!;
const select = (name: string) => host.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
const choose = (name: string, value: string) => act(async () => { select(name).value = value; select(name).dispatchEvent(new Event('change', { bubbles: true })); });
const options = (name: string) => [...select(name).options].map(option => option.textContent);

beforeEach(() => {
  localStorage.clear(); resetAllShortcuts(); media.getUserMedia.mockReset();
  devices = [{ kind: 'audioinput', deviceId: 'default', label: 'Default - Synthetic headset' }, { kind: 'audioinput', deviceId: 'communications', label: 'Communications' },
    { kind: 'audioinput', deviceId: 'a', label: 'Synthetic headset' }, { kind: 'videoinput', deviceId: 'v', label: 'Camera' }, { kind: 'audioinput', deviceId: 'b', label: '' }];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', new Proxy({ onSpeechSetup: () => () => undefined } as Record<string, unknown>, { get: (known, key: string) => known[key] ?? (() => new Promise(() => undefined)) }));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetAllShortcuts(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices'); });

it('starts without a key and lets the person record one', async () => {
  await show();
  expect(host.querySelector('.voice-key')!.textContent).toContain('Nicht belegt');
  await act(async () => button('Ändern: Diktieren').click());
  await act(async () => button('Kürzel: Aufnehmen').click());
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', code: 'F8', cancelable: true })); });
  expect(shortcutKeys('dictate')).toEqual(['F8']);
  expect(host.querySelector('.voice-key kbd')!.textContent).toBe('F8');
});

it('never opens the microphone on its own', async () => {
  await show();
  expect(media.getUserMedia).not.toHaveBeenCalled();
});

it('offers real microphones only and keeps the choice', async () => {
  await show();
  expect(options('microphone')).toEqual(['Standard des Systems', 'Synthetic headset', 'Mikrofon 2']);
  await choose('microphone', 'a');
  expect(voiceSettings().microphone).toBe('a');
  devices = devices.filter(device => device.deviceId !== 'a');
  await act(async () => { media.dispatchEvent(new Event('devicechange')); });
  expect(select('microphone').value).toBe('a');
  expect(options('microphone')).toContain('Gewähltes Mikrofon, nicht angeschlossen');
});

it('sets the run-on', async () => {
  saveVoiceSettings({ tail: 500 });
  await show('en');
  expect(select('tail').value).toBe('500');
  expect(options('tail')).toEqual(['None', '0.15 seconds', '0.25 seconds', '0.5 seconds', '1 second']);
  await choose('tail', '0');
  expect(voiceSettings().tail).toBe(0);
});

it('detects the language only when asked to, and says when the chosen one still counts', async () => {
  await show();
  const box = host.querySelector<HTMLInputElement>('input[name="detect-language"]')!;
  expect(box.checked).toBe(false);
  expect(voiceSettings().detect).toBe(false);
  expect(box.closest('label')!.textContent).toContain('Sprache automatisch erkennen');
  expect(host.querySelector('#' + box.getAttribute('aria-describedby'))!.textContent).toContain('sehr kurze');
  await act(async () => box.click());
  expect(voiceSettings().detect).toBe(true);
  localStorage.setItem('branchloom:voice', JSON.stringify({ detect: 'yes' }));
  expect(voiceSettings().detect).toBe(false);
});

it('sends after dictation only in chats the person switches on, one by one', async () => {
  await show();
  const box = (chat: string) => host.querySelector<HTMLInputElement>(`input[name="dictation-send"][value="${chat}"]`)!;
  expect([box('private').checked, box('team').checked]).toEqual([false, false]);
  expect(box('team').closest('label')!.textContent).toBe('Teamchat, alle im Projekt lesen mit');
  expect(host.querySelector('#' + box('team').closest('fieldset')!.getAttribute('aria-describedby'))!.textContent).toContain('drei Sekunden');
  await act(async () => box('team').click());
  expect(voiceSettings().send).toEqual(['team']);
  await act(async () => box('private').click());
  expect(voiceSettings().send).toEqual(['private', 'team']);
  await act(async () => box('team').click());
  expect(voiceSettings().send).toEqual(['private']);
  expect(box('team').checked).toBe(false);
  expect(findSettings('Nach dem Diktat senden', 'shared', 'de')[0]).toMatchObject({ id: 'dictationSend', go: { section: 'voice', target: '.voice-send' } });
});

it('has a place to try the key that nothing saves', async () => {
  await show();
  const field = host.querySelector<HTMLTextAreaElement>('#voice-try')!;
  expect(field.closest('form')).toBeNull();
  expect(host.querySelector(`label[for="voice-try"]`)!.textContent).toContain('Ausprobieren');
});

it('is found by push to talk in every language and every kind of project', () => {
  for (const source of ['none', 'local', 'linked', 'shared'] as const) {
    expect(findSettings('Push-to-Talk', source, 'de')[0]).toMatchObject({ id: 'talkKey', scope: 'device', go: { section: 'voice' } });
    expect(findSettings('Mikrofon', source, 'de')[0]!.go).toMatchObject({ section: 'voice' });
  }
  for (const { value } of LANGUAGE_OPTIONS) expect(findSettings('push to talk', 'local', value)[0]).toMatchObject({ id: 'talkKey' });
  expect(findSettings('Diktatsprache', 'local', 'de')[0]).toMatchObject({ id: 'dictation', go: { section: 'voice' } });
});

it('still works when the talk key was set in the list of shortcuts', async () => {
  saveShortcut('dictate', ['Mouse4']);
  await show();
  expect(host.querySelector('.voice-key kbd')!.textContent).toBe('Maustaste 4 (Zurück)');
});
