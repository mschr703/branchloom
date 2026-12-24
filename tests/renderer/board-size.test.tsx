// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardSize, boardSizeDefaults, setBoardSize, setColumnWidth } from '../../src/renderer/board-size';
import { BoardSizeButton, BoardSizeSettings } from '../../src/renderer/components/BoardSizeSettings';
import { BoardStatusMenu } from '../../src/renderer/components/BoardStatusMenu';
import { ColumnFrame } from '../../src/renderer/components/ColumnFrame';

const KEY = 'branchloom:board-size';
const html = document.documentElement;
let root: Root, host: HTMLDivElement;
const show = (node: React.ReactNode) => act(async () => root.render(node));
const click = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click());
const key = (element: Element, name: string) => act(async () => { element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const named = (text: string | RegExp) => [...document.querySelectorAll<HTMLElement>('button, summary')].find(b =>
  typeof text === 'string' ? (b.getAttribute('aria-label') ?? b.textContent)!.trim() === text : text.test(b.getAttribute('aria-label') ?? b.textContent!));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); setBoardSize(boardSizeDefaults); });
  host.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe('board size on this device', () => {
  it('leaves the board as it was until someone changes something', () => {
    expect(boardSize()).toEqual({ width: 276, columns: {}, narrowEmpty: false, cardText: true, statusBar: true, runs: true, card: null, terminal: null });
    expect(html.style.getPropertyValue('--column-width')).toBe('');
    expect(html.dataset.cardText).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps every choice after a restart', async () => {
    setBoardSize({ width: 340, narrowEmpty: true, cardText: false, statusBar: false, runs: false });
    setColumnWidth('c1', 500);
    expect(html.style.getPropertyValue('--column-width')).toBe('340px');
    expect(html.dataset.cardText).toBe('off');
    html.removeAttribute('style'); delete html.dataset.cardText;
    vi.resetModules();
    const fresh = await import('../../src/renderer/board-size');
    expect(fresh.boardSize()).toEqual({ width: 340, columns: { c1: 500 }, narrowEmpty: true, cardText: false, statusBar: false, runs: false, card: null, terminal: null });
    expect(html.style.getPropertyValue('--column-width')).toBe('340px');
    expect(html.dataset.cardText).toBe('off');
  });

  it.each(['{', '[]', 'null', '{"width":"wide","columns":[1],"narrowEmpty":"yes","statusBar":0}',
    '{"width":99999,"columns":{"a":1,"b":"300","c":null}}'])('ignores unreadable values: %s', async value => {
    localStorage.setItem(KEY, value);
    vi.resetModules();
    const fresh = await import('../../src/renderer/board-size');
    expect(fresh.boardSize()).toEqual(boardSizeDefaults);
  });

  it('keeps widths within reach and forgets the oldest ones first', () => {
    setColumnWidth('a', 5); setColumnWidth('b', 5000);
    expect(boardSize().columns).toEqual({ a: 200, b: 720 });
    for (let i = 0; i < 400; i++) setColumnWidth('c' + i, 300);
    expect(Object.keys(boardSize().columns)).toHaveLength(300);
    expect(boardSize().columns).toMatchObject({ c399: 300 });
    expect(boardSize().columns.a).toBeUndefined();
    setColumnWidth('c399', null);
    expect(boardSize().columns.c399).toBeUndefined();
  });

  it('still applies for this session when nothing can be stored', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    setBoardSize({ width: 420 });
    expect(boardSize().width).toBe(420);
    vi.restoreAllMocks();
  });
});

const column = { id: 'c1', name: 'In Arbeit' };
const Frame = (props: Partial<ComponentProps<typeof ColumnFrame>>) => <div className="board-columns">
  <ColumnFrame column={column} language="de" empty={false} dragging={false} dropTarget={false} data-column-id="c1" {...props}>
    <header><button type="button" className="inside">Neue Karte</button></header></ColumnFrame></div>;
const section = () => host.querySelector<HTMLElement>('.board-column')!;
const inside = () => host.querySelector('.inside');

describe('empty columns', () => {
  it('stay as wide as the others unless they should be narrow', async () => {
    await show(<Frame empty />);
    expect(inside()).not.toBeNull();
    expect(section().classList.contains('is-narrow')).toBe(false);
  });

  it('open with one click and offer every action again', async () => {
    setBoardSize({ narrowEmpty: true });
    await show(<Frame empty data-tint="blue" />);
    expect(section().classList.contains('is-narrow')).toBe(true);
    expect(section().dataset).toMatchObject({ columnId: 'c1', tint: 'blue' });
    expect(inside()).toBeNull();
    await click(named('Leere Spalte „In Arbeit“ öffnen'));
    expect(inside()).not.toBeNull();
    expect(document.activeElement).toBe(named('Wieder schmal zeigen'));
    await click(document.activeElement);
    expect(inside()).toBeNull();
    expect(document.activeElement).toBe(named('Leere Spalte „In Arbeit“ öffnen'));
  });

  it('never hide a column with cards or one that is being worked on', async () => {
    setBoardSize({ narrowEmpty: true });
    await show(<Frame />);
    expect(inside()).not.toBeNull();
    await show(<Frame empty keepOpen />);
    expect(inside()).not.toBeNull();
    expect(named('Wieder schmal zeigen')).toBeUndefined();
  });

  it('open under a dragged card and stay open until the drag is over', async () => {
    vi.useFakeTimers();
    setBoardSize({ narrowEmpty: true });
    await show(<Frame empty dragging />);
    expect(inside()).toBeNull();
    // Chromium drops nothing when the element under the pointer disappears. The column itself stays.
    expect(host.querySelector<HTMLElement>('.column-narrow-toggle')!.style.pointerEvents).toBe('none');
    await show(<Frame empty dragging dropTarget />);
    expect(inside()).not.toBeNull();
    await show(<Frame empty dragging />);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(inside()).not.toBeNull();
    await show(<Frame empty />);
    // The drop may still be on its way to the board. Closing now would make the column jump twice.
    expect(inside()).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(inside()).toBeNull();
  });

  it('take a card that is dropped at the moment the column opens under it', async () => {
    // The opened content is a new element below a pointer that has not moved. Chromium first asks with dragenter only.
    const enter = () => {
      const event = new Event('dragenter', { bubbles: true, cancelable: true });
      host.querySelector('.board-column')!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    setBoardSize({ narrowEmpty: true });
    await show(<Frame empty dragging dropTarget />);
    expect(enter()).toBe(true);
    await show(<Frame empty />);
    expect(enter()).toBe(false);
  });

  it('are narrow again after the last card has left, even if they were opened before', async () => {
    setBoardSize({ narrowEmpty: true });
    await show(<Frame empty />);
    await click(named(/öffnen/));
    await show(<Frame />);
    await show(<Frame empty />);
    expect(inside()).toBeNull();
  });
});

describe('width of a single column', () => {
  const handle = () => host.querySelector<HTMLElement>('[role="separator"]')!;
  const pointer = (type: string, clientX: number) => act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
    Object.assign(event, { pointerId: 1, isPrimary: true });
    handle().dispatchEvent(event);
  });
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = () => {}; HTMLElement.prototype.releasePointerCapture = () => {};
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = parseInt(this.style.getPropertyValue('--column-width') || '276', 10);
      return { left: 100, right: 100 + width, width, top: 0, bottom: 500, height: 500, x: 100, y: 0, toJSON: () => '' };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('follows the pointer and is stored when it is released', async () => {
    await show(<Frame />);
    await pointer('pointerdown', 405); await pointer('pointermove', 505);
    expect(section().style.getPropertyValue('--column-width')).toBe('376px');
    expect(boardSize().columns).toEqual({});
    await pointer('pointerup', 505);
    expect(boardSize().columns).toEqual({ c1: 376 });
    expect(section().style.getPropertyValue('--column-width')).toBe('376px');
    await act(async () => { handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(boardSize().columns).toEqual({});
    expect(section().style.getPropertyValue('--column-width')).toBe('');
  });

  it('a plain click or Escape changes nothing', async () => {
    await show(<Frame />);
    await pointer('pointerdown', 405); await pointer('pointerup', 405);
    expect(boardSize().columns).toEqual({});
    await pointer('pointerdown', 405); await pointer('pointermove', 605); await key(handle(), 'Escape');
    expect(section().style.getPropertyValue('--column-width')).toBe('');
    await pointer('pointermove', 625); await pointer('pointerup', 625);
    expect(boardSize().columns).toEqual({});
  });

  it('works with the keyboard and tells its value', async () => {
    await show(<Frame />);
    expect(handle().tabIndex).toBe(0);
    expect(handle().getAttribute('aria-label')).toBe('Breite der Spalte „In Arbeit“');
    expect(handle().getAttribute('aria-valuenow')).toBe('276');
    await key(handle(), 'ArrowRight');
    expect(boardSize().columns).toEqual({ c1: 292 });
    expect(handle().getAttribute('aria-valuenow')).toBe('292');
    await key(handle(), 'ArrowLeft'); await key(handle(), 'ArrowLeft');
    expect(boardSize().columns).toEqual({ c1: 260 });
    await key(handle(), 'End');
    expect(boardSize().columns).toEqual({ c1: 720 });
    await key(handle(), 'Delete');
    expect(boardSize().columns).toEqual({});
  });
});

describe('board size settings', () => {
  const radio = (label: string) => [...document.querySelectorAll('label')].find(l => l.textContent!.startsWith(label))!.querySelector('input')!;

  it('shows what applies today and changes it at once', async () => {
    await show(<BoardSizeSettings language="de" />);
    expect(radio('Normal').checked).toBe(true);
    expect(radio('Leere Spalten schmal').checked).toBe(false);
    for (const label of ['Kurzbeschreibung', 'Laufende Agenten', 'Agentenläufe']) expect(radio(label).checked, label).toBe(true);
    await click(radio('Breit')); await click(radio('Leere Spalten schmal')); await click(radio('Laufende Agenten'));
    expect(boardSize()).toMatchObject({ width: 340, narrowEmpty: true, statusBar: false, runs: true });
  });

  it('resets single widths and then everything', async () => {
    setColumnWidth('c1', 500); setColumnWidth('c2', 400);
    await show(<BoardSizeSettings language="de" />);
    expect(host.textContent).toContain('Spalten mit eigener Breite: 2');
    await click(named('Eigene Breiten zurücksetzen'));
    expect(boardSize().columns).toEqual({});
    expect(document.activeElement).toBe(radio('Normal'));
    expect(named('Alles zurücksetzen')).toBeUndefined();
    await click(radio('Schmal'));
    await click(named('Alles zurücksetzen'));
    expect(boardSize()).toEqual(boardSizeDefaults);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(document.activeElement).toBe(radio('Normal'));
  });

  it('opens from the board menu and gives the focus back to it', async () => {
    await show(<details open><summary>Menü</summary><BoardSizeButton language="de" /></details>);
    await click(named('Boardgröße'));
    expect(host.querySelector('details')!.open).toBe(false);
    const dialog = document.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    await click([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Fertig'));
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('summary'));
  });

  it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('is complete in %s', async language => {
    setColumnWidth('c1', 500);
    await show(<><BoardSizeSettings language={language} /><BoardStatusMenu language={language} runs={[{ id: 'a', label: 'Sample', open() {} }]} /></>);
    expect(host.textContent).not.toMatch(/undefined|\{\w+\}/);
    if (language !== 'de') expect(host.textContent).not.toMatch(/Spalte|zeigen/);
  });
});

describe('what the hidden status bar used to show', () => {
  it('stays one click away', async () => {
    const run = vi.fn(), decide = vi.fn(), dock = vi.fn();
    await show(<BoardStatusMenu language="de" runs={[1, 2, 3].map(n => ({ id: 'r' + n, label: 'Agent ' + n, open: () => run(n) }))}
      decisions={{ label: '4 offene Entscheidungen', count: 4, open: decide }} showRuns={dock} />);
    const summary = host.querySelector('summary')!;
    expect(summary.textContent).toContain('3 Agenten aktiv');
    expect(summary.textContent).toContain('4 offene Entscheidungen');
    for (const n of [1, 2, 3]) { await click(summary); await click(named('Agent ' + n)); expect(run).toHaveBeenLastCalledWith(n); }
    expect(host.querySelector('details')!.open).toBe(false);
    await click(named('4 offene Entscheidungen')); expect(decide).toHaveBeenCalledOnce();
    await click(named('Agentenläufe zeigen')); expect(dock).toHaveBeenCalledOnce();
  });

  it('stays when only decisions are open', async () => {
    await show(<BoardStatusMenu language="de" runs={[]} decisions={{ label: '1 offene Entscheidung', count: 1, open: () => {} }} />);
    expect(host.querySelector('summary')!.textContent).toContain('1 offene Entscheidung');
  });

  it('takes no room when there is nothing to show', async () => {
    await show(<BoardStatusMenu language="de" runs={[]} />);
    expect(host.innerHTML).toBe('');
  });
});
