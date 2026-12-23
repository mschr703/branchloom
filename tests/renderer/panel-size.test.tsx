// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardSize, boardSizeDefaults, setBoardSize } from '../../src/renderer/board-size';
import { CardWidthHandle, TerminalHeightHandle } from '../../src/renderer/components/PanelSizeHandle';

const html = document.documentElement;
const size = { width: 560, height: 420 };
let root: Root, host: HTMLDivElement;
const show = (node: React.ReactNode) => act(async () => root.render(node));
const handle = () => host.querySelector<HTMLElement>('[role="separator"]')!;
const key = (name: string) => act(async () => { handle().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const pointer = (type: string, clientX: number, clientY = 0) => act(async () => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
  Object.assign(event, { pointerId: 1, isPrimary: true });
  handle().dispatchEvent(event);
});
const card = <div className="drawer-backdrop"><aside className="card-drawer"><CardWidthHandle language="de" /></aside></div>;
const terminal = <section className="command-terminal-screen"><div className="session-terminal" /><TerminalHeightHandle language="de" /></section>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const measured = this.matches('.card-drawer, .session-terminal');
    return { ...measured ? size : { width: 0, height: 0 }, left: 0, right: 0, top: 0, bottom: 0, x: 0, y: 0, toJSON: () => '' };
  });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); setBoardSize(boardSizeDefaults); });
  host.remove(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('width of an opened card', () => {
  it('grows to the left, where its edge is, and comes back after a restart', async () => {
    await show(card);
    expect(html.dataset.cardWidth).toBeUndefined();
    await pointer('pointerdown', 880); await pointer('pointermove', 780);
    expect(html.style.getPropertyValue('--card-panel-width')).toBe('660px');
    expect(boardSize().card).toBeNull();
    await pointer('pointerup', 780);
    expect(boardSize().card).toBe(660);
    html.removeAttribute('style'); delete html.dataset.cardWidth;
    vi.resetModules();
    const fresh = await import('../../src/renderer/board-size');
    expect(fresh.boardSize().card).toBe(660);
    expect(html.style.getPropertyValue('--card-panel-width')).toBe('660px');
    expect(html.dataset.cardWidth).toBe('own');
  });

  it('puts the usual width back after Escape, a double click or Delete', async () => {
    await show(card);
    await pointer('pointerdown', 880); await pointer('pointermove', 780); await key('Escape');
    expect(html.dataset.cardWidth).toBeUndefined();
    expect(html.style.getPropertyValue('--card-panel-width')).toBe('');
    await key('ArrowLeft');
    expect(boardSize().card).toBe(576);
    await key('ArrowRight');
    expect(boardSize().card).toBe(544);
    await key('Delete');
    expect(boardSize().card).toBeNull();
    await key('End');
    await act(async () => { handle().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(boardSize().card).toBeNull();
    expect(html.dataset.cardWidth).toBeUndefined();
  });

  it('closes neither the card nor the drag when Escape only ends the drag', async () => {
    const close = vi.fn();
    await show(<div onKeyDown={event => { if (event.key === 'Escape') close(); }}>{card}</div>);
    await pointer('pointerdown', 880); await pointer('pointermove', 780); await key('Escape');
    expect(close).not.toHaveBeenCalled();
    await key('Escape');
    expect(close).toHaveBeenCalledOnce();
  });

  it('stays within reach and ignores unreadable values', async () => {
    await show(card);
    await pointer('pointerdown', 880); await pointer('pointermove', -9000); await pointer('pointerup', -9000);
    expect(boardSize().card).toBe(1200);
    await key('Home');
    expect(boardSize().card).toBe(380);
    localStorage.setItem('branchloom:board-size', '{"card":20,"terminal":"high"}');
    vi.resetModules();
    const fresh = await import('../../src/renderer/board-size');
    expect(fresh.boardSize()).toEqual(boardSizeDefaults);
  });
});

describe('height of a terminal', () => {
  it('grows downwards and is stored on this device', async () => {
    await show(terminal);
    expect(handle().getAttribute('aria-orientation')).toBe('horizontal');
    expect(handle().getAttribute('aria-label')).toBe('Höhe des Terminals');
    await pointer('pointerdown', 0, 500); await pointer('pointermove', 0, 580); await pointer('pointerup', 0, 580);
    expect(boardSize().terminal).toBe(500);
    expect(html.style.getPropertyValue('--terminal-height')).toBe('500px');
    expect(html.dataset.terminalHeight).toBe('own');
    await key('ArrowDown');
    expect(boardSize().terminal).toBe(436);
    await key('ArrowUp');
    expect(boardSize().terminal).toBe(404);
  });
});
