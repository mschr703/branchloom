// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SpeechModelSettings } from '../../src/renderer/components/SpeechModelSettings';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { findSettings } from '../../src/renderer/settings-search';
import { saveVoiceSettings, voiceSettings } from '../../src/renderer/voice-settings';
import { speechModels, type SpeechModelState, type SpeechSetup } from '../../src/shared/speech-models';

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, now: SpeechSetup, tell: (setup: SpeechSetup) => void;
const studio = { speechSetup: vi.fn(async () => now), onSpeechSetup: (callback: typeof tell) => { tell = callback; return () => undefined; },
  loadSpeechModel: vi.fn(), cancelSpeechModel: vi.fn(), removeSpeechModel: vi.fn(), openSpeechModelPage: vi.fn() };
const none = (id: SpeechModelState['id']): SpeechModelState => ({ id, status: 'none', done: 0, total: speechModels[id].archive.bytes, problem: null });
const setup = (light: Partial<SpeechModelState> = {}, balanced: Partial<SpeechModelState> = {}, rest: Partial<SpeechSetup> = {}, chinese: Partial<SpeechModelState> = {}): SpeechSetup =>
  ({ models: [{ ...none('whisper-base'), ...light }, { ...none('parakeet-v3'), ...balanced }, { ...none('x-asr-zh-en'), ...chinese }], python: false, free: 52_300_000_000, folder: '/models', ...rest });
const show = (language: LanguagePreference = 'de') => act(async () => root.render(<SpeechModelSettings language={language} />));
/** Numbers and units are joined with a space that does not break. */
const text = (element: Element = host) => element.textContent!.replaceAll('\u00a0', ' ');
const row = (index: number) => host.querySelectorAll<HTMLElement>('.speech-model')[index]!;
const button = (index: number, name: string) => [...row(index).querySelectorAll('button')].find(item => item.textContent === name)!;
const names = (index: number) => [...row(index).querySelectorAll('.speech-model-actions button')].map(item => item.textContent);
const radio = (index: number) => row(index).querySelector<HTMLInputElement>('input[type="radio"]')!;
const click = (element: HTMLElement) => act(async () => element.click());

beforeEach(() => {
  localStorage.clear(); now = setup();
  for (const call of [studio.loadSpeechModel, studio.cancelSpeechModel, studio.removeSpeechModel, studio.openSpeechModelPage]) call.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('studio', studio);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('tells size, memory, languages, license and source before anything is downloaded', async () => {
  await show();
  expect(text()).toContain('52,3 GB');
  expect(text(row(0))).toContain('Leicht');
  for (const fact of ['Whisper base', 'OpenAI', '208 MB', '161 MB', '450 MB', 'Chinesisch', 'MIT', 'k2-fsa']) expect(text(row(0))).toContain(fact);
  for (const fact of ['Ausgewogen', 'Parakeet', 'NVIDIA', '488 MB', '672 MB', '960 MB', 'CC BY 4.0']) expect(text(row(1))).toContain(fact);
  expect(studio.loadSpeechModel).not.toHaveBeenCalled();
  expect(radio(0).checked || radio(1).checked).toBe(false);
  await click(button(1, 'CC BY 4.0'));
  expect(studio.openSpeechModelPage).toHaveBeenCalledWith('parakeet-v3', 'license');
});

it('keeps the download size in sight and folds everything only a few look for', async () => {
  await show();
  const more = row(0).querySelector('details')!;
  expect(more.open).toBe(false);
  expect(text(more.querySelector('summary')!)).toBe('Einzelheiten · 208 MB Download, 161 MB auf dem Gerät');
  for (const fact of ['Whisper base', '450 MB', 'MIT', 'k2-fsa']) expect(text(more.querySelector('dl')!)).toContain(fact);
});

it('downloads only after a click, shows how far it is and lets the person stop', async () => {
  await show();
  button(1, 'Laden').focus();
  await click(button(1, 'Laden'));
  expect(studio.loadSpeechModel).toHaveBeenCalledWith('parakeet-v3');
  await act(async () => tell(setup({}, { status: 'loading', done: 122_000_000 })));
  expect(row(1).querySelector('progress')).toMatchObject({ value: 122_000_000, max: speechModels['parakeet-v3'].archive.bytes });
  expect(text(row(1))).toContain('122 MB von 488 MB');
  expect(document.activeElement).toBe(button(1, 'Abbrechen'));
  expect(button(0, 'Laden').disabled).toBe(true);
  await click(button(1, 'Abbrechen'));
  expect(studio.cancelSpeechModel).toHaveBeenCalledWith('parakeet-v3');
  await act(async () => tell(setup({}, { status: 'checking', done: 1 })));
  expect(text(row(1))).toContain('Wird geprüft');
  await act(async () => tell(setup({}, { status: 'unpacking', done: 1 })));
  expect(text(row(1))).toContain('Wird entpackt');
  await act(async () => tell(setup({}, { status: 'ready' })));
  // Whoever downloads a model wants to use it.
  expect(voiceSettings().model).toBe('parakeet-v3');
  expect(radio(1).checked).toBe(true);
});

it('offers to go on or to throw away what is there after an interruption', async () => {
  now = setup({ status: 'paused', done: 100_000_000, problem: 'offline' });
  await show();
  expect(row(0).querySelector('[role="alert"]')!.textContent).toContain('Internetverbindung');
  expect(text(row(0))).toContain('100 MB von 208 MB');
  expect(names(0)).toEqual(['Weiter laden', 'Verwerfen']);
  await click(button(0, 'Weiter laden'));
  expect(studio.loadSpeechModel).toHaveBeenCalledWith('whisper-base');
  await click(button(0, 'Verwerfen'));
  expect(studio.removeSpeechModel).toHaveBeenCalledWith('whisper-base');
});

it('distinguishes a rounded 488 MB from a complete archive waiting for local verification', async () => {
  const total = 488_140_948;
  // With the former catalogue, even this complete replacement looked 110,943 bytes short.
  now = setup({}, { status: 'paused', done: total, total: 488_251_891, problem: 'offline' });
  await show();
  expect(text(row(1))).toMatch(/Noch 111 kB zu laden/i);
  expect(text(row(1))).not.toContain('488 MB von 488 MB');
  await act(async () => tell(setup({}, { status: 'paused', done: total - 1, total, problem: 'offline' })));
  expect(text(row(1))).not.toContain('488 MB von 488 MB');
  expect(text(row(1))).toMatch(/Noch 1 (Byte|B) zu laden/);
  expect(names(1)).toEqual(['Weiter laden', 'Verwerfen']);
  await act(async () => tell(setup({}, { status: 'paused', done: total, total, problem: 'offline' })));
  expect(text(row(1))).not.toContain('Internetverbindung');
  expect(names(1)).toEqual(['Prüfen und einrichten', 'Verwerfen']);
  await act(async () => tell(setup({}, { status: 'paused', done: total, total, problem: 'unpacking' })));
  expect(text(row(1))).toContain('Download vollständig');
  expect(text(row(1))).toContain('Beim Entpacken');
  expect(text(row(1))).not.toMatch(/Internetverbindung|Geladen und geprüft/);
  expect(radio(1).disabled).toBe(true);
  await click(button(1, 'Prüfen und einrichten'));
  expect(studio.loadSpeechModel).toHaveBeenCalledWith('parakeet-v3');
  await act(async () => tell(setup({}, { status: 'checking', done: total })));
  expect(text(row(1))).toContain('Wird geprüft');
  expect(radio(1).disabled).toBe(true);
  await act(async () => tell(setup({}, { status: 'unpacking', done: total })));
  expect(text(row(1))).toContain('Wird entpackt');
  expect(radio(1).disabled).toBe(true);
  await act(async () => tell(setup({}, { status: 'ready' })));
  expect(radio(1).disabled).toBe(false);
  expect(text(row(1))).toContain('Geladen und geprüft');
});

it.each([['space', 'zu wenig Platz'], ['damaged', 'beschädigt'], ['failed', 'ließ sich nicht einrichten']] as const)('explains the problem %s', async (problem, text) => {
  now = setup({ problem });
  await show();
  expect(row(0).querySelector('[role="alert"]')!.textContent).toContain(text);
  expect(names(0)).toEqual(['Laden']);
});

it('removes a model only after a second click on another place', async () => {
  now = setup({ status: 'ready' });
  await show();
  expect(names(0)).toEqual(['Entfernen']);
  await click(button(0, 'Entfernen'));
  expect(text(row(0))).toContain('161 MB');
  expect(names(0)).toEqual(['Behalten', 'Entfernen']);
  await click(button(0, 'Behalten'));
  expect(names(0)).toEqual(['Entfernen']);
  await click(button(0, 'Entfernen')); await click(button(0, 'Entfernen'));
  expect(studio.removeSpeechModel).toHaveBeenCalledTimes(1);
});

it('lets the person choose between the models that are there and shows the one in use', async () => {
  saveVoiceSettings({ model: 'parakeet-v3' });
  now = setup({ status: 'ready' });
  await show();
  expect(radio(0).checked).toBe(true); expect(radio(1).disabled).toBe(true);
  await act(async () => tell(setup({ status: 'ready' }, { status: 'ready' })));
  expect(radio(1).checked).toBe(true);
  await click(radio(0));
  expect(voiceSettings().model).toBe('whisper-base'); expect(radio(0).checked).toBe(true);
});

it('offers a model of its own for Chinese and never makes it a choice against the others', async () => {
  await show();
  for (const fact of ['Chinesisch', 'X-ASR', '136 MB', '175 MB', 'Chinesisch und Englisch', 'Apache 2.0', 'Diktatsprache']) expect(text(row(2))).toContain(fact);
  expect(radio(2)).toBeNull();
  await click(button(2, 'Laden'));
  expect(studio.loadSpeechModel).toHaveBeenCalledWith('x-asr-zh-en');
  expect(voiceSettings().model).toBe('whisper-base');
  await act(async () => tell(setup({}, { status: 'ready' }, {}, { status: 'ready' })));
  expect(radio(1).checked).toBe(true);
  await act(async () => tell(setup({}, {}, {}, { status: 'ready' })));
  expect(radio(0).checked || radio(1).checked).toBe(false);
  expect(names(2)).toEqual(['Entfernen']);
});

it('says when files are missing and offers them again', async () => {
  now = setup({ status: 'damaged' });
  await show();
  expect(text(row(0))).toContain('unvollständig');
  expect(names(0)).toEqual(['Neu laden', 'Entfernen']);
});

it('mentions the earlier Python setup only where it exists, and an unknown free space not at all', async () => {
  await show();
  expect(text()).not.toContain('Python');
  await act(async () => tell(setup({}, {}, { python: true, free: null })));
  expect(text()).toContain('Python');
  expect(text()).not.toContain('52,3 GB'); expect(text()).not.toContain('Frei');
});

it('shows why the app refused', async () => {
  studio.loadSpeechModel.mockRejectedValue(new Error("Error invoking remote method 'studio:loadSpeechModel': Error: Es wird schon ein Sprachmodell geladen."));
  await show();
  await click(button(0, 'Laden'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('Es wird schon ein Sprachmodell geladen.');
});

it('speaks every language and is found by the words people use', async () => {
  const seen = new Set<string>();
  for (const { value } of LANGUAGE_OPTIONS) {
    await show(value);
    seen.add(host.querySelector('h4')!.textContent!); seen.add(names(0)[0]!);
    expect(text()).not.toMatch(/\{\w+\}|undefined/);
    expect(findSettings('Whisper', 'local', value)[0]).toMatchObject({ id: 'speechModel', go: { section: 'voice' } });
  }
  expect(seen.size).toBe(LANGUAGE_OPTIONS.length * 2);
  expect(findSettings('X-ASR', 'none', 'de')[0]).toMatchObject({ id: 'speechModel' });
  expect(findSettings('Sprachmodell', 'none', 'de')[0]).toMatchObject({ id: 'speechModel' });
  expect(findSettings('offline', 'none', 'de')[0]).toMatchObject({ id: 'speechModel' });
});
