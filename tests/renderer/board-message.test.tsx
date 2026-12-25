// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardMessage } from '../../src/renderer/components/BoardMessage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();
const show = (text = 'Die Karte, die du offen hattest, wurde archiviert oder gelöscht.') =>
  act(() => root.render(<BoardMessage text={text} language="de" onClose={onClose} />));
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const hide = (hidden: boolean) => act(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
});

beforeEach(() => { vi.useFakeTimers(); onClose.mockClear(); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); delete (document as { hidden?: boolean }).hidden; vi.useRealTimers(); });

it('leaves by itself and gives a new text its own time', () => {
  show();
  pass(7_000);
  show('Karte archiviert.');
  pass(7_000);
  expect(onClose).not.toHaveBeenCalled();
  pass(1_000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('stays while the pointer or the focus is on it', () => {
  show();
  const message = host.querySelector('p')!;
  const button = host.querySelector('button')!;
  act(() => { message.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
  pass(60_000);
  act(() => { message.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })); });
  act(() => button.focus());
  pass(60_000);
  expect(onClose).not.toHaveBeenCalled();
  act(() => button.blur());
  pass(8_000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('waits for the person when the window is out of sight', () => {
  hide(true);
  show();
  pass(60_000);
  expect(onClose).not.toHaveBeenCalled();
  hide(false);
  pass(8_000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('has a named button to close it', () => {
  show();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Meldung schließen"]')!.click());
  expect(onClose).toHaveBeenCalledTimes(1);
});
