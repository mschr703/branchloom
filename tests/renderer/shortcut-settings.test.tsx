// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { ShortcutSettings } from '../../src/renderer/components/ShortcutSettings';
import type { LanguagePreference } from '../../src/renderer/language';
import { resetAllShortcuts, saveShortcut, shortcutKeys } from '../../src/renderer/shortcuts';

beforeEach(() => { localStorage.clear(); resetAllShortcuts(); });

async function mount(node: React.ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(node));
  const row = (title: string) => [...host.querySelectorAll<HTMLElement>('.shortcut-row')].find(item => item.querySelector('.shortcut-name')?.textContent === title)!;
  const button = (scope: Element, name: string) => [...scope.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => (item.getAttribute('aria-label') ?? item.textContent)!.startsWith(name))!;
  const click = (element: HTMLElement) => act(async () => { element.focus(); element.click(); });
  const press = async (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    await act(async () => { document.activeElement!.dispatchEvent(event); });
    return event;
  };
  const type = async (value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>('.shortcut-search input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const shown = () => [...host.querySelectorAll('.shortcut-name')].map(item => item.textContent);
  return { host, row, button, click, press, type, shown };
}
const list = (language: LanguagePreference = 'de') => <ShortcutSettings language={language} />;

it('lists every shortcut by area and says which ones are fixed', async () => {
  const { host, row, button } = await mount(list());
  expect([...host.querySelectorAll('h4')].map(item => item.textContent)).toEqual(['Überall', 'Auf dem Board', 'Beim Schreiben', 'Im Terminal', 'Ansichten öffnen', 'Auf dem Whiteboard']);
  expect(row('Im Projekt suchen').querySelector('kbd')?.textContent).toBe('Strg K');
  expect(row('Board öffnen').textContent).toContain('Nicht belegt');
  expect(row('In einer Notiz eine andere Notiz verknüpfen').textContent).toContain('Fest');
  expect(button(row('In einer Notiz eine andere Notiz verknüpfen'), 'Ändern')).toBeUndefined();
});

it('finds actions by name and by key', async () => {
  const { host, type, shown } = await mount(list());
  await type('termin');
  expect(shown()).toEqual(['Terminal verlassen', 'Projekt-Terminal öffnen']);
  await type('strg k');
  expect(shown()).toEqual(['Im Projekt suchen', 'In einer Notiz eine andere Notiz verknüpfen']);
  await type('f6');
  expect(shown()).toEqual(['Terminal verlassen']);
  await type('xyz');
  expect(shown()).toEqual([]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Kein Kürzel passt zu „xyz“.');
});

it('records a new shortcut, saves it and keeps the page from acting on the keys', async () => {
  const page = vi.fn();
  window.addEventListener('keydown', page);
  onTestFinished(() => window.removeEventListener('keydown', page));
  const { host, row, button, click, press } = await mount(list());
  await click(button(row('Board öffnen'), 'Ändern'));
  await click(button(row('Board öffnen'), 'Kürzel: Aufnehmen'));
  expect(row('Board öffnen').textContent).toContain('Tasten drücken');
  // A modifier alone is only the beginning.
  await press('Control', { ctrlKey: true });
  expect(row('Board öffnen').querySelector('.shortcut-held')?.textContent).toBe('Strg');
  const event = await press('b', { ctrlKey: true });
  expect(event.defaultPrevented).toBe(true);
  expect(page).not.toHaveBeenCalled();
  expect(shortcutKeys('open:board')).toEqual(['Mod+B']);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('„Board öffnen“ liegt jetzt auf Strg+B.');
  // The focus stays where the person was working.
  expect(document.activeElement).toBe(button(row('Board öffnen'), 'Kürzel: Aufnehmen'));
});

it('names the conflict before anything is saved and offers free keys', async () => {
  const { row, button, click, press } = await mount(list());
  await click(button(row('Board öffnen'), 'Ändern'));
  await click(button(row('Board öffnen'), 'Kürzel: Aufnehmen'));
  await press('k', { ctrlKey: true });
  const alert = row('Board öffnen').querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('Strg+K ist schon belegt mit „Im Projekt suchen“. Nichts wurde geändert.');
  expect(shortcutKeys('open:board')).toEqual([]);
  expect(shortcutKeys('search')).toEqual(['Mod+K']);
  await click(button(alert, 'Strg+Umschalt+K'));
  expect(shortcutKeys('open:board')).toEqual(['Mod+Shift+K']);
  expect(row('Board öffnen').querySelector('[role="alert"]')).toBeNull();
});

it('cancels a recording with Escape, Tab and a click elsewhere', async () => {
  const { row, button, click, press } = await mount(list());
  const search = () => row('Im Projekt suchen');
  await click(button(search(), 'Ändern'));
  for (const leave of [() => press('Escape'), () => press('Tab'), () => act(async () => (document.activeElement as HTMLElement).blur())]) {
    await click(button(search(), 'Kürzel: Aufnehmen'));
    expect(search().textContent).toContain('Tasten drücken');
    const event = await leave();
    // Tab has to move on as usual.
    if (event?.key === 'Tab') expect(event.defaultPrevented).toBe(false);
    expect(search().textContent).not.toContain('Tasten drücken');
    expect(shortcutKeys('search')).toEqual(['Mod+K']);
  }
});

it('adds an alternative, replaces the first key and removes both again', async () => {
  const { host, row, button, click, press } = await mount(list());
  const search = () => row('Im Projekt suchen');
  await click(button(search(), 'Ändern'));
  await click(button(search(), 'Alternative: Aufnehmen'));
  await press('s', { altKey: true });
  await click(button(search(), 'Kürzel: Aufnehmen'));
  await press('j', { ctrlKey: true });
  expect(shortcutKeys('search')).toEqual(['Mod+J', 'Alt+S']);
  await click(button(search(), 'Kürzel: Entfernen'));
  expect(shortcutKeys('search')).toEqual(['Alt+S']);
  await click(button(search(), 'Kürzel: Entfernen'));
  expect(shortcutKeys('search')).toEqual([]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('„Im Projekt suchen“ hat jetzt kein Kürzel.');
  await click(button(search(), 'Standard wiederherstellen (Strg+K)'));
  expect(shortcutKeys('search')).toEqual(['Mod+K']);
  expect(button(search(), 'Standard wiederherstellen')).toBeUndefined();
});

it('keeps recording when a key cannot be used and explains why', async () => {
  const { row, button, click, press } = await mount(list());
  await click(button(row('Terminal verlassen'), 'Ändern'));
  expect(button(row('Terminal verlassen'), 'Kürzel: Entfernen').disabled).toBe(true);
  await click(button(row('Terminal verlassen'), 'Kürzel: Aufnehmen'));
  await press('@', { ctrlKey: true, altKey: true });
  expect(row('Terminal verlassen').querySelector('[role="alert"]')?.textContent).toContain('Diese Taste lässt sich nicht als Kürzel verwenden.');
  await press('Process', { keyCode: 229 });
  expect(row('Terminal verlassen').querySelector('[role="alert"]')?.textContent).toContain('Eine Eingabehilfe ist aktiv.');
  await press('F8');
  expect(shortcutKeys('leaveTerminal')).toEqual(['F8']);
});

it('resets everything and takes the reset back', async () => {
  saveShortcut('search', ['Mod+J']);
  saveShortcut('open:board', ['Mod+K']);
  const { host, row, button, click } = await mount(list());
  await click(button(host, 'Alle zurücksetzen'));
  expect([shortcutKeys('search'), shortcutKeys('open:board')]).toEqual([['Mod+K'], []]);
  expect(button(host, 'Alle zurücksetzen')).toBeUndefined();
  await click(button(host, 'Rückgängig'));
  expect([shortcutKeys('search'), shortcutKeys('open:board')]).toEqual([['Mod+J'], ['Mod+K']]);
  // The default of the search is in use elsewhere, so it is not taken away silently.
  await click(button(row('Im Projekt suchen'), 'Ändern'));
  await click(button(row('Im Projekt suchen'), 'Standard wiederherstellen'));
  expect(row('Im Projekt suchen').querySelector('[role="alert"]')?.textContent).toContain('Strg+K ist schon belegt mit „Board öffnen“.');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('shows no German words in %s', async language => {
  const { host, click } = await mount(list(language));
  await click(host.querySelector<HTMLButtonElement>('.shortcut-row button')!);
  expect(host.textContent).not.toMatch(/Strg|Umschalt|öffnen|Ändern|Aufnehmen|Entfernen|Nicht belegt|Überall/);
});

it('has its own section in the settings', async () => {
  const { host, click } = await mount(<ProjectSettingsView />);
  const tab = host.querySelector<HTMLButtonElement>('#settings-tab-shortcuts')!;
  expect(tab.textContent).toContain('Tastenkürzel');
  await click(tab);
  const panel = host.querySelector<HTMLElement>('#settings-panel-shortcuts')!;
  expect(panel.hidden).toBe(false);
  expect(panel.querySelector('h3')?.textContent).toBe('Tastenkürzel');
  expect(panel.querySelector('.settings-scope')?.getAttribute('data-scope')).toBe('device');
  expect(panel.querySelectorAll('.shortcut-row').length).toBeGreaterThan(20);
});
