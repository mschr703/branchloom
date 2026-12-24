// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { comboOf, isCombo } from '../../src/shared/shortcuts';

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;
type Module = typeof import('../../src/renderer/shortcuts');
const KEY = 'branchloom:shortcuts';
/** A fresh copy reads the saved shortcuts as the app does after a restart. */
async function start(saved?: unknown): Promise<Module> {
  if (saved !== undefined) localStorage.setItem(KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  vi.resetModules();
  return import('../../src/renderer/shortcuts');
}
const press = (key: string, more: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...more });

beforeEach(() => { localStorage.clear(); document.body.replaceChildren(); });

it('names a key press the same way on every keyboard', () => {
  const of = (key: string, more: KeyboardEventInit = {}) => comboOf(press(key, more));
  expect(of('k', { ctrlKey: true })).toBe('Mod+K');
  expect(of('K', { metaKey: true, shiftKey: true })).toBe('Mod+Shift+K');
  expect(of('F6')).toBe('F6');
  expect(of('Enter', { ctrlKey: true })).toBe('Mod+Enter');
  // A Russian keyboard reports the letter that is printed on it, the place of the key stays the same.
  expect(of('л', { ctrlKey: true, code: 'KeyK' })).toBe('Mod+K');
  // A French keyboard has A where others have Q. The printed letter counts.
  expect(of('a', { ctrlKey: true, code: 'KeyQ' })).toBe('Mod+A');
  // Shift turns a digit into another sign, and the sign differs per country.
  expect(of('!', { ctrlKey: true, shiftKey: true, code: 'Digit1' })).toBe('Mod+Shift+1');
  expect(of('˚', { altKey: true, code: 'KeyK' })).toBe('Alt+K');
  expect(of('?', { shiftKey: true, code: 'Minus' })).toBe('?');
  expect(of('+', { altKey: true })).toBe('Alt+Plus');
});

it('leaves typing aids, single modifiers and the AltGr key alone', () => {
  for (const event of [press('Control', { ctrlKey: true }), press('Shift', { shiftKey: true }), press('Dead'), press('Process'), press('Unidentified'),
    press('@', { ctrlKey: true, altKey: true, code: 'KeyQ' }), press('Escape'), press('Tab'), press('Backspace')]) expect(comboOf(event), event.key).toBeNull();
});

it('recognizes only combinations it could have recorded itself', () => {
  for (const combo of ['Mod+K', 'Alt+Shift+F2', 'M', 'F12', 'Alt+Plus', '?', 'Mod+ArrowUp', 'Mod+Ä']) expect(isCombo(combo), combo).toBe(true);
  for (const combo of ['', 'mod+k', 'Mod', 'Mod+Alt+K', 'Shift+Mod+K', 'K+K', 'F99', 'Mod+Escape', 'Mod+ab', 7, null]) expect(isCombo(combo), String(combo)).toBe(false);
});

it('behaves as before until someone changes a shortcut', async () => {
  const s = await start();
  expect(s.shortcutKeys('search')).toEqual(['Mod+K']);
  expect(s.shortcutKeys('moveCard')).toEqual(['M']);
  expect(s.shortcutKeys('send')).toEqual(['Mod+Enter']);
  expect(s.shortcutKeys('leaveTerminal')).toEqual(['F6']);
  // New actions stay without a key, so no key suddenly does something new.
  const unbound = s.shortcutIds.filter(id => id.startsWith('open:'));
  expect(unbound.length).toBeGreaterThan(8);
  for (const id of unbound) expect(s.shortcutKeys(id), id).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('starts out without a single conflict', async () => {
  const s = await start();
  for (const id of s.shortcutIds) if (!s.isFixed(id)) for (const combo of s.shortcutKeys(id)) expect(s.shortcutProblem(id, combo), id).toBeNull();
});

it('keeps a changed shortcut and an alternative after a restart', async () => {
  const first = await start();
  expect(first.saveShortcut('search', ['Mod+J', 'Alt+S'])).toBeNull();
  expect(first.isShortcut('search', press('k', { ctrlKey: true }))).toBe(false);
  const later = await start();
  expect(later.shortcutKeys('search')).toEqual(['Mod+J', 'Alt+S']);
  expect(later.isShortcut('search', press('j', { ctrlKey: true }))).toBe(true);
  expect(later.isShortcut('search', press('s', { altKey: true }))).toBe(true);
});

it('refuses a combination that something else already uses', async () => {
  const s = await start();
  expect(s.saveShortcut('open:board', ['Mod+K'])).toEqual({ kind: 'taken', combo: 'Mod+K', by: 'search' });
  expect(s.saveShortcut('send', ['Mod+K'])).toEqual({ kind: 'taken', combo: 'Mod+K', by: 'search' });
  expect(s.saveShortcut('search', ['Mod+Enter'])).toEqual({ kind: 'taken', combo: 'Mod+Enter', by: 'send' });
  expect(s.saveShortcut('search', ['Mod+J', 'Mod+J'])).toEqual({ kind: 'taken', combo: 'Mod+J', by: 'search' });
  expect(s.shortcutKeys('open:board')).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('keeps the areas apart', async () => {
  const s = await start();
  // The whiteboard uses F and the terminal F6. A card on the board and the app may use the same key.
  expect(s.saveShortcut('moveCard', ['F'])).toBeNull();
  expect(s.saveShortcut('open:board', ['F6'])).toBeNull();
  expect(s.shortcutKeys('leaveTerminal')).toEqual(['F6']);
});

it('protects keys of the system, of text editing and of typing', async () => {
  const s = await start();
  for (const combo of ['Mod+C', 'Mod+V', 'Mod+Z', 'Mod+Shift+Z', 'Mod+A', 'Mod+R', 'Mod+W', 'Alt+F4', 'F11', 'F12'])
    expect(s.shortcutProblem('open:board', combo), combo).toEqual({ kind: 'reserved', combo });
  // A bare letter would swallow what someone types.
  expect(s.shortcutProblem('open:board', 'B')).toEqual({ kind: 'modifier', combo: 'B' });
  expect(s.shortcutProblem('send', 'Enter')).toEqual({ kind: 'modifier', combo: 'Enter' });
  // Enter opens a card and arrows move the focus.
  expect(s.shortcutProblem('moveCard', 'Enter')).toEqual({ kind: 'navigation', combo: 'Enter' });
  expect(s.shortcutProblem('moveCard', 'Shift+ArrowDown')).toEqual({ kind: 'navigation', combo: 'Shift+ArrowDown' });
  // The shell owns the plain Ctrl keys and Alt.
  for (const combo of ['Mod+L', 'Alt+B', 'Q']) expect(s.shortcutProblem('leaveTerminal', combo), combo).toEqual({ kind: 'shell', combo });
  for (const combo of ['F8', 'Mod+Shift+L', 'Shift+F6']) expect(s.shortcutProblem('leaveTerminal', combo), combo).toBeNull();
});

it('suggests free combinations that would really be accepted', async () => {
  const s = await start();
  for (const [id, combo] of [['open:board', 'Mod+K'], ['open:board', 'Mod+C'], ['send', 'Enter'], ['leaveTerminal', 'Mod+L'], ['moveCard', 'Enter']] as const) {
    const free = s.freeShortcuts(id, combo);
    expect(free.length, id + combo).toBeGreaterThan(0);
    for (const option of free) expect(s.shortcutProblem(id, option), option).toBeNull();
  }
  expect(s.freeShortcuts('open:board', 'Mod+K')[0]).toBe('Mod+Shift+K');
});

it('never leaves the keyboard trapped in the terminal', async () => {
  const s = await start();
  expect(s.saveShortcut('leaveTerminal', [])).toEqual({ kind: 'required', combo: '' });
  expect(s.saveShortcut('search', [])).toBeNull();
  expect(s.shortcutKeys('search')).toEqual([]);
  const broken = await start({ leaveTerminal: [] });
  expect(broken.shortcutKeys('leaveTerminal')).toEqual(['F6']);
});

it('resets one shortcut only while its old keys are free', async () => {
  const s = await start();
  s.saveShortcut('search', ['Mod+J']);
  s.saveShortcut('open:ideas', ['Mod+K']);
  expect(s.resetShortcut('search')).toEqual({ kind: 'taken', combo: 'Mod+K', by: 'open:ideas' });
  expect(s.shortcutKeys('search')).toEqual(['Mod+J']);
  expect(s.resetShortcut('open:ideas')).toBeNull();
  expect(s.resetShortcut('search')).toBeNull();
  expect(s.shortcutKeys('search')).toEqual(['Mod+K']);
  expect(s.changedShortcuts()).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('forgets a change that leads back to the default', async () => {
  const s = await start();
  s.saveShortcut('moveCard', ['V']);
  expect(s.changedShortcuts()).toEqual(['moveCard']);
  s.saveShortcut('moveCard', ['M']);
  expect(s.changedShortcuts()).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('tells screen readers both spellings of the main key', async () => {
  const s = await start({ search: ['Mod+J', 'F8'] });
  expect(s.ariaShortcut('search')).toBe('Control+J Meta+J F8');
  expect(s.ariaShortcut('moveCard')).toBe('M');
  expect(s.ariaShortcut('open:board')).toBeUndefined();
});

it('resets everything at once and can take that back', async () => {
  const s = await start();
  s.saveShortcut('search', ['Mod+J']);
  s.saveShortcut('open:ideas', ['Mod+K']);
  const before = s.resetAllShortcuts();
  expect(s.shortcutKeys('search')).toEqual(['Mod+K']);
  expect(s.shortcutKeys('open:ideas')).toEqual([]);
  s.restoreShortcuts(before);
  expect(s.shortcutKeys('search')).toEqual(['Mod+J']);
  expect((await start()).shortcutKeys('open:ideas')).toEqual(['Mod+K']);
});

it('survives damaged and outdated saved values', async () => {
  for (const saved of ['{', 'null', '[]', '"x"', { search: 'Mod+J' }, { search: [7, 'nope'] }, { gone: ['Mod+J'] }, { linkNote: ['Mod+J'] }]) {
    const s = await start(saved);
    expect(s.shortcutKeys('search'), JSON.stringify(saved)).toEqual(['Mod+K']);
    expect(s.shortcutKeys('linkNote')).toEqual(['Mod+K']);
  }
  // A combination that is no longer allowed is dropped, the rest stays.
  expect((await start({ search: ['Mod+C', 'Mod+J'] })).shortcutKeys('search')).toEqual(['Mod+J']);
  // Twice the same combination: the first action keeps it. A default steps back for the person's own choice.
  const twice = await start({ 'open:board': ['Mod+J'], 'open:ideas': ['Mod+J'], 'open:team': ['Mod+K'] });
  expect([twice.shortcutKeys('open:board'), twice.shortcutKeys('open:ideas'), twice.shortcutKeys('search')]).toEqual([['Mod+J'], [], []]);
});

it('still applies a change when the storage is blocked', async () => {
  const s = await start();
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(s.saveShortcut('search', ['Mod+J'])).toBeNull();
  blocked.mockRestore();
  expect(s.shortcutKeys('search')).toEqual(['Mod+J']);
});

it('stays out of the way while an input method composes text', async () => {
  const s = await start();
  expect(s.isShortcut('send', press('Enter', { ctrlKey: true }))).toBe(true);
  expect(s.isShortcut('send', press('Enter', { ctrlKey: true, isComposing: true }))).toBe(false);
  // React hands over its own event, the original one carries the composing state.
  expect(s.isShortcut('send', { ...plain('Enter'), ctrlKey: true, nativeEvent: press('Enter', { isComposing: true }) })).toBe(false);
  // Some input methods report 229 for the key that ends the composition.
  expect(s.isShortcut('send', press('Enter', { ctrlKey: true, keyCode: 229 }))).toBe(false);
});
const plain = (key: string) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });

it('sends a chat message with Enter alone or the chosen key, never with Shift or while composing', async () => {
  const s = await start({ send: ['Alt+S'] });
  for (const event of [press('Enter'), press('s', { altKey: true })]) expect(s.sendsMessage(event)).toBe(true);
  for (const event of [press('Enter', { shiftKey: true }), press('Enter', { altKey: true }), press('Enter', { isComposing: true }),
    press('Enter', { keyCode: 229 }), { ...plain('Enter'), nativeEvent: press('Enter', { isComposing: true }) }, press('a')])
    expect(s.sendsMessage(event)).toBe(false);
});

it('finds app shortcuts everywhere except inside a terminal', async () => {
  const s = await start({ 'open:board': ['F8'] });
  document.body.innerHTML = '<input><div class="xterm"><textarea></textarea></div>';
  const at = (selector: string, event: KeyboardEvent) => {
    let found: unknown;
    const listen = (e: Event) => { found = s.appShortcut(e as KeyboardEvent); };
    window.addEventListener('keydown', listen);
    document.querySelector(selector)!.dispatchEvent(event);
    window.removeEventListener('keydown', listen);
    return found;
  };
  expect(at('body', press('F8'))).toBe('open:board');
  expect(at('input', press('k', { ctrlKey: true }))).toBe('search');
  expect(at('.xterm textarea', press('k', { ctrlKey: true }))).toBeNull();
  expect(at('body', press('x', { ctrlKey: true }))).toBeNull();
  expect(at('body', press('m'))).toBeNull();
  const used = press('F8'); used.preventDefault();
  expect(at('body', used)).toBeNull();
});

it.each(languages)('writes keys and names in %s', async language => {
  const s = await start();
  const { shortcutText, comboLabel, shortcutTitle, withShortcut } = await import('../../src/renderer/shortcut-language');
  const names = s.shortcutIds.map(id => shortcutTitle(id, language));
  expect(names.every(name => name.trim().length > 1)).toBe(true);
  expect(new Set(names).size).toBe(names.length);
  expect(comboLabel('Mod+K', language)).toBe(language === 'de' ? 'Strg+K' : 'Ctrl+K');
  expect(comboLabel('Alt+Plus', language)).toBe('Alt++');
  expect(shortcutText(language).title).toBeTruthy();
  // Hints below a text field name the key that really works.
  const hint = { de: 'Strg/⌘ + Enter zum Fragen', en: 'Ctrl/⌘ + Enter to ask', fr: 'Ctrl/⌘ + Entrée pour demander', 'zh-CN': '按 Ctrl/⌘ + Enter 提问', ru: 'Ctrl/⌘ + Enter' }[language];
  expect(withShortcut('send', hint, language)).toBe(hint);
  s.saveShortcut('send', ['Mod+J']);
  expect(withShortcut('send', hint, language)).toContain(language === 'de' ? 'Strg+J' : 'Ctrl+J');
  expect(withShortcut('send', hint, language)).not.toMatch(/Ent/);
  s.saveShortcut('send', []);
  expect(withShortcut('send', hint, language)).toBe('');
});
