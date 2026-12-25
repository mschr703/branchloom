// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppVersion, WhatsNewButton } from '../../src/renderer/components/WhatsNew';
import { setThemeChoice } from '../../src/renderer/theme';
import { notes } from '../../src/renderer/whats-new/notes';

const first = notes.items[0]!, last = notes.items.at(-1)!, end = notes.items.length - 1;
const releaseNews = vi.fn(), releaseNewsSeen = vi.fn();
const prototype = HTMLDialogElement.prototype;
const before = (['showModal', 'close'] as const).map(name => [name, Object.getOwnPropertyDescriptor(prototype, name)] as const);
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const show = (content: ReactNode) => act(async () => root.render(content));
const start = (version: string, seen: string | null, language: 'de' | 'en' | 'ru' = 'de') => { releaseNews.mockResolvedValue({ version, seen }); return show(<AppVersion language={language} />); };
const dialog = () => document.querySelector<HTMLDialogElement>('dialog.whats-new');
const click = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click());
const tabs = () => [...dialog()!.querySelectorAll<HTMLButtonElement>('[role=tab]')];
const chosen = () => tabs().findIndex(tab => tab.getAttribute('aria-selected') === 'true');
const seenPicture = () => dialog()!.querySelector('img[data-shown=true]')!.getAttribute('src');
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks();
  releaseNewsSeen.mockResolvedValue(undefined);
  vi.stubGlobal('studio', { releaseNews, releaseNewsSeen });
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { setThemeChoice({ theme: 'light', light: 'light', dark: 'dark', system: false }); root.unmount(); }); document.body.replaceChildren(); vi.unstubAllGlobals();
  for (const [name, property] of before) if (property) Object.defineProperty(prototype, name, property); else Reflect.deleteProperty(prototype, name);
});

it('opens once after the update and only counts as seen when it is closed', async () => {
  await start(notes.version, '0.1.1');
  expect(dialog()?.open).toBe(true);
  expect(dialog()!.querySelector('h2')!.textContent).toBe(`Branchloom ${notes.version}`);
  expect(dialog()!.textContent).toContain('Das ist neu in dieser Version.');
  expect(releaseNewsSeen).not.toHaveBeenCalled();
  await click([...dialog()!.querySelectorAll('button')].at(-1));
  expect(dialog()).toBeNull();
  expect(releaseNewsSeen).toHaveBeenCalledOnce();
});

it('closes with Escape as well', async () => {
  await start(notes.version, null);
  const cancel = new Event('cancel', { cancelable: true });
  await act(async () => { dialog()!.dispatchEvent(cancel); });
  expect(cancel.defaultPrevented).toBe(true);
  expect(dialog()).toBeNull();
  expect(releaseNewsSeen).toHaveBeenCalledOnce();
});

it('stays closed when there is nothing unseen, and the version beside the name opens it', async () => {
  await start(notes.version, notes.version);
  expect(dialog()).toBeNull();
  const version = host.querySelector<HTMLButtonElement>('.app-version')!;
  expect(version.textContent).toBe(notes.version);
  expect(version.getAttribute('aria-label')).toBe(`Version ${notes.version}, Was ist neu`);
  await click(version);
  expect(dialog()?.open).toBe(true);
});

it('says since when it is new after a small update without news', async () => {
  const version = notes.version.replace(/\d+$/, last => String(Number(last) + 1));
  await start(version, notes.version, 'en');
  await click(host.querySelector('.app-version'));
  expect(dialog()!.querySelector('h2')!.textContent).toBe(`Branchloom ${version}`);
  expect(dialog()!.textContent).toContain(`This is new as of version ${notes.version}.`);
});

it('leaves the place empty when the version cannot be read, and closes even if that is not saved', async () => {
  releaseNews.mockRejectedValueOnce(new Error('database is locked'));
  await show(<AppVersion key="failed" language="de" />);
  expect(host.innerHTML).toBe('');
  releaseNewsSeen.mockRejectedValue(new Error('database is locked'));
  releaseNews.mockResolvedValue({ version: notes.version, seen: null });
  await show(<AppVersion key="again" language="de" />);
  await click([...dialog()!.querySelectorAll('button')].at(-1));
  expect(dialog()).toBeNull();
});

it('shows one picture and one text at a time, by mouse and by keyboard', async () => {
  await start(notes.version, null);
  const texts = () => [...dialog()!.querySelectorAll('.whats-new-texts p')].filter(text => text.getAttribute('aria-hidden') !== 'true').map(text => text.textContent);
  expect(chosen()).toBe(0);
  expect(texts()).toEqual([first.text.de]);
  expect(seenPicture()).toContain(`${first.id}-de-light`);
  await click(tabs()[end]);
  expect(texts()).toEqual([last.text.de]);
  expect(seenPicture()).toContain(`${last.id}-de-light`);

  tabs()[end]!.focus();
  await press('ArrowDown'); expect(chosen()).toBe(0); expect(document.activeElement).toBe(tabs()[0]);
  await press('ArrowUp'); expect(chosen()).toBe(end);
  await press('Home'); expect(chosen()).toBe(0);
  await press('End'); expect(chosen()).toBe(end);
  expect(tabs().map(tab => tab.tabIndex)).toEqual(notes.items.map((_, index) => index === end ? 0 : -1));
});

it('takes the picture that fits the language and the theme', async () => {
  await start(notes.version, null, 'ru');
  expect(seenPicture()).toContain(`${first.id}-en-light`);
  await act(async () => setThemeChoice({ theme: 'dark', light: 'light', dark: 'dark', system: false }));
  expect(dialog()!.querySelectorAll('img')).toHaveLength(notes.items.length);
  expect(seenPicture()).toContain(`${first.id}-en-dark`);
  expect(tabs()[0]!.textContent).toBe(first.title.ru);
});

it('opens from the settings without touching what was seen', async () => {
  await show(<WhatsNewButton version={notes.version} language="de" />);
  await click(host.querySelector('button'));
  expect(dialog()?.open).toBe(true);
  await click([...dialog()!.querySelectorAll('button')].at(-1));
  expect(dialog()).toBeNull();
  expect(releaseNewsSeen).not.toHaveBeenCalled();
});
