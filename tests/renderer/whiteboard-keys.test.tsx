// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { ShortcutSettings } from '../../src/renderer/components/ShortcutSettings';
import { useWhiteboardKeys, WhiteboardShortcuts } from '../../src/renderer/components/WhiteboardShortcuts';
import { WhiteboardSelectAll, WhiteboardTools } from '../../src/renderer/components/WhiteboardTools';
import { WhiteboardUndo } from '../../src/renderer/components/WhiteboardUndo';
import { useProposalText } from '../../src/renderer/components/whiteboard-proposal-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { problemText } from '../../src/renderer/shortcut-language';
import { freeShortcuts, isFixed, resetAllShortcuts, saveShortcut, shortcutIds, shortcutKeys, shortcutProblem, type ShortcutId } from '../../src/renderer/shortcuts';
import { UiLanguageContext } from '../../src/renderer/ui-language';

beforeEach(() => { localStorage.clear(); resetAllShortcuts(); });

async function mount(node: ReactNode, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
  const press = async (selector: string, key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    await act(async () => { host.querySelector(selector)!.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  return { host, press };
}
const names = ['selectAll', 'fit', 'note', 'text', 'column', 'list', 'line', 'connect', 'undo', 'redo', 'escape'] as const;
function Board({ actions }: { actions: Record<typeof names[number], () => void> }) {
  return <section className="wb-view" {...useWhiteboardKeys(actions)}><div className="canvas" tabIndex={0} /><textarea /><WhiteboardShortcuts actions={actions} /></section>;
}
const board = async () => {
  const ran: string[] = [];
  const actions = Object.fromEntries(names.map(name => [name, () => { ran.push(name); }])) as Record<typeof names[number], () => void>;
  const { host, press } = await mount(<Board actions={actions} />);
  return { host, press, ran, on: async (key: string, more?: KeyboardEventInit) => { ran.length = 0; await press('.canvas', key, more); return ran.join(); } };
};
const ctrl = { ctrlKey: true };

it('keeps every whiteboard key as it was until someone changes it', async () => {
  const { host, on } = await board();
  for (const [key, action, more] of [['f', 'fit'], ['n', 'note'], ['t', 'text'], ['c', 'column'], ['k', 'list'], ['l', 'line'], ['v', 'connect'], ['Escape', 'escape'],
    ['a', 'selectAll', ctrl], ['z', 'undo', ctrl], ['y', 'redo', ctrl], ['Z', 'redo', { ctrlKey: true, shiftKey: true }], ['z', 'undo', { metaKey: true }]] as const)
    expect(await on(key, more), key).toBe(action);
  for (const [key, more] of [['N', { shiftKey: true }], ['n', { altKey: true }], ['n', ctrl], ['A', { ctrlKey: true, shiftKey: true }], ['n', { repeat: true }],
    ['Escape', ctrl], ['x', {}]] as const) expect(await on(key, more), key).toBe('');
  expect(await on('?', { shiftKey: true })).toBe('');
  expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(false);
});

it('works with the changed key and forgets the old one', async () => {
  expect(saveShortcut('wb:note', ['B', 'Alt+N'])).toBeNull();
  expect(saveShortcut('wb:undo', ['U'])).toBeNull();
  expect(saveShortcut('wb:line', [])).toBeNull();
  expect(saveShortcut('wb:help', ['H'])).toBeNull();
  const { host, press, ran, on } = await board();
  expect([await on('b'), await on('n', { altKey: true }), await on('n'), await on('u'), await on('z', ctrl), await on('l')]).toEqual(['note', 'note', '', 'undo', '', '']);
  await on('?');
  expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(true);
  await on('h');
  expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(false);
  // Escape stays fixed, and typing never triggers a tool.
  expect(await on('Escape')).toBe('escape');
  ran.length = 0;
  expect(await press('textarea', 'b')).toBe(false);
  expect(await press('textarea', 'z', ctrl)).toBe(false);
  expect(ran).toEqual([]);
});

it('follows a change while the whiteboard is open', async () => {
  const { host, on } = await board();
  await act(async () => { saveShortcut('wb:fit', ['G']); });
  expect([await on('g'), await on('f')]).toEqual(['fit', '']);
  const keys = [...host.querySelectorAll('.wb-key-list button')].map(item => [item.querySelector('span')?.textContent, item.querySelector('kbd')?.textContent]);
  expect(keys).toContainEqual(['Alles einpassen', 'G']);
  expect(keys).toContainEqual(['Alle Boxen auswählen', 'Strg A']);
});

it('finds the key on a Cyrillic keyboard and waits for an input method', async () => {
  const { on } = await board();
  expect(await on('т', { code: 'KeyN' })).toBe('note');
  expect(await on('n', { isComposing: true })).toBe('');
  expect(await on('n', { keyCode: 229 })).toBe('');
});

it('checks new keys against the whiteboard, the app and the canvas', () => {
  const own = shortcutIds.filter(id => id.startsWith('wb:'));
  expect(own).toHaveLength(12);
  for (const id of own) {
    expect(isFixed(id), id).toBe(false);
    for (const combo of shortcutKeys(id)) expect(shortcutProblem(id, combo), id).toBeNull();
  }
  expect(shortcutProblem('wb:note', 'T')).toEqual({ kind: 'taken', combo: 'T', by: 'wb:text' });
  expect(shortcutProblem('wb:note', 'Mod+K')).toEqual({ kind: 'taken', combo: 'Mod+K', by: 'search' });
  expect(shortcutProblem('wb:note', 'Mod+C')).toEqual({ kind: 'reserved', combo: 'Mod+C' });
  // The board and the whiteboard never listen together.
  expect(shortcutProblem('wb:note', 'M')).toBeNull();
  // Arrows move boxes, Enter and Space use what has the focus.
  for (const combo of ['Enter', 'Space', 'ArrowLeft', 'Shift+ArrowUp', 'Delete']) expect(shortcutProblem('wb:note', combo), combo).toEqual({ kind: 'canvas', combo });
  // These keys edit text elsewhere. On the canvas they may trade places.
  expect(saveShortcut('wb:redo', ['Mod+Shift+Z'])).toBeNull();
  expect(saveShortcut('wb:undo', ['Mod+Z', 'Mod+Y'])).toBeNull();
  expect(shortcutProblem('open:board', 'Mod+Y')).toEqual({ kind: 'reserved', combo: 'Mod+Y' });
  for (const option of freeShortcuts('wb:note', 'T')) expect(shortcutProblem('wb:note', option), option).toBeNull();
  expect(freeShortcuts('wb:note', 'T')[0]).toBe('Shift+T');
});

it('reads whiteboard keys again after a restart and drops what does not fit', async () => {
  localStorage.setItem('branchloom:shortcuts', JSON.stringify({ 'wb:note': ['B'], 'wb:fit': ['Enter'], 'wb:text': ['B'], search: ['Mod+J'] }));
  vi.resetModules();
  const later = await import('../../src/renderer/shortcuts');
  const keys = (id: ShortcutId) => later.shortcutKeys(id);
  expect([keys('wb:note'), keys('wb:fit'), keys('wb:text'), keys('search'), keys('wb:undo')]).toEqual([['B'], ['F'], ['T'], ['Mod+J'], ['Mod+Z']]);
});

const none = () => undefined;
const tools = <><WhiteboardTools dragType="x" disabled={false} open onOpenChange={none} onShape={none} connecting={false} connectDisabled={false} onConnect={none}
  drawing={false} lineDisabled={false} onLine={none} onChecklist={none} onImage={none} onColumn={none}><span /></WhiteboardTools>
<WhiteboardSelectAll total={2} selected={0} onSelect={none} /><WhiteboardUndo undo={none} redo={none} /></>;
function Applied() { return <p id="applied">{useProposalText().applied}</p>; }

it('names the real key on every button, or no key at all', async () => {
  const { host } = await mount(<>{tools}<Applied /></>);
  const seen = (selector: string) => { const item = host.querySelector(selector)!; return [item.getAttribute('title'), item.getAttribute('aria-keyshortcuts')]; };
  expect(seen('[data-tool=note]')).toEqual(['Notiz hinzufügen (N) · klicken oder ziehen', 'N']);
  expect(seen('[data-tool=image]')).toEqual(['Bild hinzufügen · klicken oder ziehen', null]);
  expect(seen('.wb-select-all')).toEqual(['Alle auswählen (Strg+A)', 'Control+A Meta+A']);
  expect(seen('.wb-step')).toEqual(['Rückgängig (Strg+Z)', 'Control+Z Meta+Z']);
  expect(host.querySelector('#applied')?.textContent).toBe('Übernommen. Rückgängig mit Strg+Z.');
  expect(host.querySelector('.sketch-key-help kbd')?.textContent).toBe('?');
  await act(async () => { saveShortcut('wb:note', ['B']); saveShortcut('wb:connect', ['Shift+V']); saveShortcut('wb:selectAll', []); saveShortcut('wb:undo', []); saveShortcut('wb:help', []); });
  expect(seen('[data-tool=note]')).toEqual(['Notiz hinzufügen (B) · klicken oder ziehen', 'B']);
  expect(seen('.wb-tool-connect')[0]).toContain('Verbinden (Umschalt+V) · ');
  expect(seen('.wb-tool-connect')[1]).toBe('Shift+V');
  expect(seen('.wb-select-all')).toEqual(['Alle auswählen', null]);
  expect(seen('.wb-step')).toEqual(['Rückgängig', null]);
  expect(host.querySelector('#applied')?.textContent).toBe('Übernommen.');
  expect(host.querySelector('.sketch-key-help kbd')).toBeNull();
});

it.each([['en', 'Applied. Undo with Ctrl+Z.'], ['fr', 'Appliqué. Annuler avec Ctrl+Z.'], ['zh-CN', '已应用。按 Ctrl+Z 撤销。'], ['ru', 'Применено. Отменить: Ctrl+Z.']] as const)(
  'keeps the sentence after a proposal and explains the canvas keys in %s', async (language, sentence) => {
    const { host } = await mount(<Applied />, language);
    expect(host.querySelector('#applied')?.textContent).toBe(sentence);
    expect(problemText({ kind: 'canvas', combo: 'Delete' }, language)).not.toMatch(/undefined|\{|Boxen/);
  });

it('offers the whiteboard keys in the settings like all others', async () => {
  const { host } = await mount(<ShortcutSettings language="de" />);
  const row = [...host.querySelectorAll<HTMLElement>('.shortcut-row')].find(item => item.querySelector('.shortcut-name')?.textContent === 'Alles einpassen')!;
  expect(row.textContent).not.toContain('Fest');
  expect(row.querySelector('button')?.getAttribute('aria-label')).toBe('Ändern: Alles einpassen');
  expect(host.textContent).not.toContain('noch fest');
});
