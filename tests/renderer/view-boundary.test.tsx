// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ViewBoundary } from '../../src/renderer/components/ViewBoundary';
import { CanReload, useWindowReload } from '../../src/renderer/window-reload';

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, broken: boolean;
function Part({ text }: { text: string }) { if (broken) throw new Error('Synthetic drawing failure'); return <p>{text}</p>; }
const show = (node: React.ReactNode) => act(async () => root.render(node));
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label || item.getAttribute('aria-label') === label);
const press = (label: string) => act(async () => button(label)!.click());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  localStorage.clear(); broken = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('keeps the rest of the window and names the view that failed', async () => {
  await show(<><nav>Board</nav><ViewBoundary place={{ view: 'Kalender' }} about="calendar"><Part text="Dezember" /></ViewBoundary></>);
  expect(host.querySelector('nav')!.textContent).toBe('Board');
  expect(host.querySelector('[role=alert] h2')!.textContent).toBe('„Kalender“ lässt sich gerade nicht anzeigen');
  expect(host.textContent).toContain('laufende Agenten sind davon nicht betroffen');
  expect(host.textContent).not.toContain('Synthetic');
  broken = false;
  await press('Noch einmal versuchen');
  expect(host.textContent).toBe('BoardDezember');
});

it('offers a reload once trying again did not help', async () => {
  await show(<ViewBoundary place="chat"><Part text="Hallo" /></ViewBoundary>);
  expect(button('Branchloom neu laden')).toBeUndefined();
  await press('Noch einmal versuchen');
  expect(host.querySelector('h2')!.textContent).toBe('Das Gespräch lässt sich gerade nicht anzeigen');
  expect(button('Noch einmal versuchen')).toBeUndefined();
  expect(button('Branchloom neu laden')).toBeDefined();
});

function Missing({ css = false }: { css?: boolean }): never {
  if (css) throw new Error('Unable to preload CSS for file:///synthetic/ReturnReport-old.css');
  throw new TypeError('Failed to fetch dynamically imported module: file:///synthetic/ReturnReport-old.js');
}

it.each([true, false])('offers a direct, optional reload when a view file is missing (CSS %s)', async css => {
  const canReload = vi.fn(() => false), close = vi.fn();
  await show(<CanReload.Provider value={canReload}><ViewBoundary place={{ view: 'Bericht nach der Pause' }}
    dismiss={{ label: 'Schließen', close }}><Missing css={css} /></ViewBoundary></CanReload.Provider>);
  expect(host.textContent).toContain('nach einem Update');
  expect(host.textContent).not.toContain('file:');
  expect(button('Noch einmal versuchen')).toBeUndefined();
  expect(button('Fehler kopieren')).toBeUndefined();
  expect(canReload).not.toHaveBeenCalled();
  await press('Branchloom neu laden');
  expect(canReload).toHaveBeenCalledOnce();
  expect(host.querySelector('[role=status]')?.textContent).toContain('Das Fenster bleibt offen');
  await press('Schließen');
  expect(close).toHaveBeenCalledOnce();
});

it('holds the window for hidden inputs, pending work and leave guards without consenting to discard anything', async () => {
  const ask = vi.fn(() => true);
  vi.stubGlobal('confirm', ask);
  const check = vi.fn(() => window.confirm('Discard?'));
  let canReload!: () => boolean;
  function Screen() {
    const reload = useWindowReload(check);
    canReload = reload.canReload;
    return <div onInputCapture={reload.onInputCapture}><textarea hidden /><ViewBoundary place="chat"><Missing /></ViewBoundary></div>;
  }
  await show(<Screen />);
  const draft = host.querySelector('textarea')!;
  draft.value = 'Unsent text';
  draft.dispatchEvent(new Event('input', { bubbles: true }));
  expect(canReload()).toBe(false);
  expect(draft.value).toBe('Unsent text');
  draft.value = '';
  draft.setAttribute('data-hold-reload', 'true');
  expect(canReload()).toBe(false);
  expect(check).not.toHaveBeenCalled();
  draft.removeAttribute('data-hold-reload');
  expect(canReload()).toBe(false);
  expect(check).toHaveBeenCalledOnce();
  expect(ask).not.toHaveBeenCalled();
  expect(window.confirm).toBe(ask);
  check.mockReturnValue(true);
  expect(canReload()).toBe(true);
});

it('tells an update what is not saved right now, but not what was only searched for', async () => {
  let unsaved!: () => boolean;
  const stop = vi.fn();
  vi.stubGlobal('studio', { onUnsavedAsked: (callback: () => boolean) => { unsaved = callback; return stop; } });
  function Screen({ free }: { free: boolean }) {
    const reload = useWindowReload(() => free);
    return <div onInputCapture={reload.onInputCapture}><input type="search" /><input /></div>;
  }
  await show(<Screen free />);
  const [search, title] = host.querySelectorAll('input');
  const write = (field: HTMLInputElement, text: string) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
  write(search!, 'Boot');
  expect(unsaved()).toBe(false);
  write(title!, 'New title');
  expect(unsaved()).toBe(true);
  write(title!, '');
  expect(unsaved()).toBe(false);
  await show(<Screen free={false} />);
  expect(unsaved()).toBe(true);
  await show(null);
  expect(stop).toHaveBeenCalledOnce();
});

it('starts fresh for another view, but not when the same one is drawn again', async () => {
  const view = (about: string, text: string) => <ViewBoundary place={{ view: about }} about={about}><Part text={text} /></ViewBoundary>;
  await show(view('Kalender', 'Dezember'));
  broken = false;
  await show(view('Kalender', 'Januar'));
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  await show(view('Memory', 'Notizen'));
  expect(host.textContent).toBe('Notizen');
});

it('leaves the board usable when an open card fails', async () => {
  function Board() {
    const [card, open] = useState<string | undefined>('Boot');
    return <><p>Alle Karten</p>{card && <ViewBoundary place="card" about={card} onCloseCard={() => open(undefined)}><Part text={card} /></ViewBoundary>}</>;
  }
  await show(<Board />);
  expect(host.querySelector('.card-drawer h2')!.textContent).toBe('Diese Karte lässt sich gerade nicht anzeigen');
  await press('Karte schließen');
  expect(host.textContent).toBe('Alle Karten');
});

it('copies the error only when somebody asks for it', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await show(<ViewBoundary place="app"><Part text="App" /></ViewBoundary>);
  expect(writeText).not.toHaveBeenCalled();
  expect(button('Branchloom neu laden')).toBeDefined();
  await press('Fehler kopieren');
  expect(writeText.mock.calls[0]![0]).toContain('Synthetic drawing failure');
  expect(button('Fehler kopiert')).toBeDefined();
});

it.each([['en', '“Calendar” cannot be shown right now'], ['fr', '« Calendar » ne peut pas s’afficher pour le moment'], ['zh-CN', '“Calendar”暂时无法显示'], ['ru', '«Calendar» сейчас не открывается']])(
  'speaks %s', async (language, title) => {
    localStorage.setItem('branchloom:language', language);
    await show(<ViewBoundary place={{ view: 'Calendar' }}><Part text="" /></ViewBoundary>);
    expect(host.querySelector('h2')!.textContent!.replace(/\s/g, ' ')).toBe(title);
  });
