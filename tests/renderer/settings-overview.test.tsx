// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { findSettings } from '../../src/renderer/settings-search';

const project = { id: 'p', name: 'Sample project', path: 'C:\\Samples\\project', createdAt: '' };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let studio: { openCommunityPage: ReturnType<typeof vi.fn>; releaseUpdateState: ReturnType<typeof vi.fn> };
const render = (props: ComponentProps<typeof ProjectSettingsView> = {}) =>
  act(async () => root.render(<ProjectSettingsView onThemeChange={() => undefined} {...props} />));
const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const info = () => host.querySelector<HTMLElement>('#settings-panel-updates')!;
const block = (name: string) => [...info().querySelectorAll<HTMLElement>('.setting-group')].find(group => group.querySelector('h4')?.textContent === name)!;
const drawing = (element: Element | null | undefined) => element?.querySelector('svg')?.innerHTML ?? '';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  studio = { openCommunityPage: vi.fn().mockResolvedValue(undefined),
    releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '1.2.3', availableVersion: null, percent: null, message: null }) };
  // Everything else stays unanswered, as it does while a slow computer still loads.
  vi.stubGlobal('studio', new Proxy(studio, { get: (own, name) => Reflect.get(own, name)
    ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('gives every section its own symbol without changing its name for a screen reader', async () => {
  await render({ project });
  const drawings = tabs().map(tab => drawing(tab));
  expect(drawings).toHaveLength(17);
  expect(drawings.every(Boolean)).toBe(true);
  expect(new Set(drawings).size).toBe(drawings.length);
  expect(tabs().every(tab => tab.querySelector('svg')!.getAttribute('aria-hidden') === 'true')).toBe(true);
  expect(tabs()[0]!.textContent).toBe('Rechte');
});

it('keeps what belongs to Branchloom itself apart from the device', async () => {
  await render({ project });
  const names = [...host.querySelectorAll('.app-settings-group')].map(group => group.textContent);
  expect(names).toEqual(['Projekt', 'Dieses Gerät', 'Branchloom']);
  expect(tabs().at(-1)!.textContent).toBe('Info');
  expect([...host.querySelectorAll('.app-settings-jump optgroup')].map(group => group.getAttribute('label'))).toEqual(names);
  expect(host.querySelector('.app-settings-jump optgroup:last-child')!.textContent).toBe('Info');
});

it('marks each subject of a section with a symbol', async () => {
  for (const section of ['app', 'board', 'runs', 'changes', 'terminal', 'voice', 'shortcuts', 'updates'] as const) {
    await act(async () => root.render(<ProjectSettingsView key={section} initialSection={section} onThemeChange={() => undefined} />));
    const headings = [...host.querySelectorAll(`#settings-panel-${section} h4`)];
    expect(headings.length, section).toBeGreaterThan(0);
    for (const heading of headings) {
      const subject = heading.closest('.setting-group, .theme-settings, .app-language-settings, .board-size-settings, .shortcut-settings section, .speech-models, .voice-key');
      expect(subject?.querySelector(':scope > .setting-icon svg'), `${section}: ${heading.textContent}`).toBeTruthy();
    }
  }
});

it('marks the rules of a project with a symbol too, and names the section like the list beside it', async () => {
  Object.assign(studio, { snapshot: vi.fn().mockResolvedValue({ project, columns: [], cards: [], agents: [], workflows: [], phaseRules: [], queue: null }) });
  await render({ project, initialSection: 'workflows', onNavigate: () => undefined });
  const panel = host.querySelector('#settings-panel-workflows')!;
  expect(panel.querySelector('h3')!.textContent).toBe(host.querySelector('#settings-tab-workflows')!.textContent);
  expect([...panel.querySelectorAll('h4')].map(heading => heading.textContent)).toEqual(['Workflow-Regeln', 'Regeln der Spalten']);
  expect([...panel.querySelectorAll('.setting-group')].every(group => group.querySelector(':scope > .setting-icon svg'))).toBe(true);
});

it('shows the version, where work is stored and the license on the info page', async () => {
  await render({ initialSection: 'updates' });
  expect(info().querySelector('h3')!.textContent).toBe('Info');
  expect(info().textContent).toContain('1.2.3');
  expect(block('Wo deine Arbeit liegt').querySelectorAll('.setting-row')).toHaveLength(3);
  expect(block('Lizenz').textContent).toContain('PolyForm Noncommercial 1.0.0');
});

it('names a newer version only when the updater has found one', async () => {
  await render({ initialSection: 'updates' });
  expect(info().textContent).not.toContain('verfügbar.');
  studio.releaseUpdateState.mockResolvedValue({ phase: 'available', currentVersion: '1.2.3', availableVersion: '1.3.0', percent: null, message: null });
  await act(async () => root.render(<ProjectSettingsView key="again" initialSection="updates" />));
  expect(info().textContent).toContain('Update 1.3.0 verfügbar');
});

it('opens guide, issues, chat, license and used software by name only', async () => {
  await render({ initialSection: 'updates' });
  const links = [...info().querySelectorAll<HTMLButtonElement>('button[data-page]')];
  for (const link of links) await act(async () => link.click());
  expect(studio.openCommunityPage.mock.calls.flat()).toEqual(['guide', 'issues', 'discord', 'license', 'software']);
});

it('says so when the browser does not open and keeps the other links usable', async () => {
  studio.openCommunityPage.mockRejectedValueOnce(new Error('private details'));
  await render({ initialSection: 'updates' });
  const guide = () => info().querySelector<HTMLButtonElement>('[data-page="guide"]')!;
  await act(async () => guide().click());
  expect(block('Hilfe').querySelector('[role="alert"]')!.textContent).toBe('Die Seite ließ sich nicht öffnen. Versuche es noch einmal.');
  expect(info().textContent).not.toContain('private details');
  await act(async () => guide().click());
  expect(block('Hilfe').querySelector('[role="alert"]')).toBeNull();
  studio.openCommunityPage.mockRejectedValueOnce(new Error('private details'));
  await act(async () => info().querySelector<HTMLButtonElement>('[data-page="license"]')!.click());
  expect(info().querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(block('Lizenz').querySelector('[role="alert"]')).not.toBeNull();
});

it('leads each hit of the search to a subject that is really there', async () => {
  await render({ initialSection: 'updates' });
  for (const [word, name] of [['Fehler melden', 'Hilfe'], ['Datenschutz', 'Wo deine Arbeit liegt'], ['Lizenz', 'Lizenz']] as const) {
    const { go } = findSettings(word, 'none', 'de')[0]!;
    expect('target' in go && info().querySelector(go.target!), word).toBe(block(name));
  }
});

it('finds the new subjects in the search in every language', () => {
  const words = { de: ['Fehler melden', 'Datenschutz', 'Lizenz'], en: ['report bug', 'privacy', 'license'], fr: ['signaler', 'confidentialité', 'licence'],
    'zh-CN': ['反馈', '隐私', '许可'], ru: ['сообщить', 'приватность', 'лицензия'] };
  for (const { value } of LANGUAGE_OPTIONS) expect(words[value].map(word => findSettings(word, 'none', value)[0]?.id), value).toEqual(['help', 'storage', 'license']);
});
