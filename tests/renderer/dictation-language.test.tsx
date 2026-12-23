// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { DesignVoiceTask } from '../../src/renderer/components/DesignVoiceTask';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { dictationLanguage, saveDictationLanguage } from '../../src/renderer/dictation-language';
import { persistLanguage } from '../../src/renderer/language';
import type { DesignSelection } from '../../src/shared/design-inspection';
import type { ProjectSnapshot } from '../../src/shared/types';

const date = '2026-01-01T00:00:00.000Z';
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Synthetic', path: 'C:\\synthetic', createdAt: date },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: 'codex', model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'p', columnId: 'todo', title: 'Synthetic card', description: '', priority: 'none', labels: [], position: 0, createdAt: date, updatedAt: date, archivedAt: null }],
  agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'paused', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: date },
};
const selection = { id: '00000000-0000-4000-8000-000000000001', projectId: 'p', sourceUrl: 'http://127.0.0.1:5173/',
  selector: 'button#save', tag: 'button', text: 'Save' } as DesignSelection;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const transcribe = vi.fn();
const button = (name: string) => [...host.querySelectorAll('button')].find(item =>
  item.textContent?.includes(name) || item.getAttribute('aria-label')?.includes(name))!;
const click = (name: string) => act(async () => { button(name).click(); await new Promise(done => setTimeout(done, 0)); });

/** Stands in for the browser recorder: one chunk of synthetic bytes, no microphone. */
class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive'; mimeType = 'audio/webm';
  ondataavailable?: (event: { data: Blob }) => void; onstop?: () => Promise<void>; onerror?: () => void;
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    const data = Object.assign(new Blob(['x'.repeat(200)]), { arrayBuffer: async () => new ArrayBuffer(200) });
    this.ondataavailable?.({ data }); void this.onstop?.();
  }
}

beforeEach(() => {
  localStorage.clear(); transcribe.mockReset().mockResolvedValue('dictated text');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Blob.prototype.arrayBuffer ??= async () => new ArrayBuffer(200);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }) } });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('studio', new Proxy({ transcribe } as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? (key.startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices'); Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

it('stays German until someone chooses, whatever the interface language is', () => {
  expect(dictationLanguage()).toBe('de');
  persistLanguage('fr');
  expect(dictationLanguage()).toBe('de');
});

it('keeps the dictation choice when the interface language changes, and the other way round', () => {
  saveDictationLanguage('ru');
  persistLanguage('en');
  expect(dictationLanguage()).toBe('ru');
  expect(localStorage.getItem('branchloom:language')).toBe('en');
});

it('ignores a damaged choice', () => {
  localStorage.setItem('branchloom:dictation-language', 'de; rm');
  expect(dictationLanguage()).toBe('de');
});

it('keeps the choice for this session when browser storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  saveDictationLanguage('en');
  expect(dictationLanguage()).toBe('en');
  vi.restoreAllMocks();
  saveDictationLanguage('de');
});

it('offers its own choice in the settings and is found by everyday words', async () => {
  const onLanguageChange = vi.fn();
  await act(async () => root.render(<ProjectSettingsView language="de" onLanguageChange={onLanguageChange} />));
  const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Mikrofon');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(document.activeElement).toBe(host.querySelector('input[name="dictation-language"][value="de"]'));
  await act(async () => host.querySelector<HTMLInputElement>('input[name="dictation-language"][value="fr"]')!.click());
  expect(dictationLanguage()).toBe('fr');
  expect(host.querySelector<HTMLInputElement>('input[name="dictation-language"][value="fr"]')!.checked).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[name="app-language"][value="de"]')!.checked).toBe(true);
  expect(onLanguageChange).not.toHaveBeenCalled();
});

it('sends the chosen language with a card dictation and only fills the text field', async () => {
  saveDictationLanguage('en');
  const mutate = vi.fn(async () => null);
  await act(async () => root.render(createElement(CardPanel, { card: snapshot.cards[0]!, snapshot, mutate,
    onClose: () => undefined, onOpenCard: () => undefined })));
  await click('Sprechen'); await click('Aufnahme beenden');
  expect(transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), 'en', expect.any(String));
  expect([...host.querySelectorAll('textarea')].some(item => item.value === 'dictated text')).toBe(true);
  expect(mutate).not.toHaveBeenCalled();
});

it('sends the chosen language with a design request and names it next to the button', async () => {
  saveDictationLanguage('zh-CN');
  await act(async () => root.render(createElement(DesignVoiceTask, { projectId: 'p', selection, columns: snapshot.columns,
    queueState: 'off', onOpenCard: () => undefined, onCreated: () => undefined, onCancel: () => undefined })));
  expect(host.textContent).toContain('Diktatsprache: 简体中文');
  await click('Wunsch aufnehmen'); await click('Aufnahme beenden');
  expect(transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), 'zh-CN', expect.any(String));
});
