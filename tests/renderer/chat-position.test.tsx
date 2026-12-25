// @vitest-environment jsdom
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChatPosition } from '../../src/renderer/use-chat-position';

/** A chat of messages that get taller when the window gets narrower, as text does. */
const letters = 24_000;
let width: number, height: number, host: HTMLElement, root: Root, resized: () => void;
const tall = () => letters / width;

function Chat({ messages, start }: { messages: number; /** Begins at this message instead of at the end. */ start?: number }) {
  const list = useRef<HTMLDivElement>(null), remember = useChatPosition(list, '.message');
  useEffect(() => {
    list.current!.scrollTop = start === undefined ? list.current!.scrollHeight : start * tall();
    remember();
  }, [messages, start]);
  return <div className="list" ref={list}>{Array.from({ length: messages }, (_, i) => <p className="message" key={i}>{i}</p>)}</div>;
}
const list = () => host.querySelector<HTMLElement>('.list')!;
const show = (messages: number, start?: number) => act(async () => root.render(<Chat messages={messages} start={start} />));
const size = (next: { width?: number; height?: number }) => { width = next.width ?? width; height = next.height ?? height; resized(); };
const scroll = (top: number) => { list().scrollTop = top; list().dispatchEvent(new Event('scroll')); };
const toEnd = () => list().scrollHeight - list().scrollTop - list().clientHeight;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { constructor(done: () => void) { resized = done; } observe() { resized(); } disconnect() { resized = () => undefined; } });
  width = 800; height = 300;
  const own = HTMLElement.prototype, inList = (item: HTMLElement) => item.classList.contains('list');
  vi.spyOn(own, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(own, 'clientHeight', 'get').mockImplementation(() => height);
  vi.spyOn(own, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.children.length * tall(); });
  let top = 0;
  vi.spyOn(own, 'scrollTop', 'get').mockImplementation(() => top);
  vi.spyOn(own, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, value) { top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); });
  vi.spyOn(own, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const y = inList(this) ? 0 : [...this.parentElement!.children].indexOf(this) * tall() - top;
    return new DOMRect(0, y, width, inList(this) ? height : tall());
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('stays at the newest message when the chat gets narrower, lower or wide again', async () => {
  await show(40);
  expect(toEnd()).toBe(0);
  for (const next of [{ width: 400 }, { height: 200 }, { width: 800, height: 300 }]) { size(next); expect(toEnd()).toBe(0); }
});

it('keeps the message at the top edge for whoever reads further up', async () => {
  await show(40);
  scroll(10 * tall() - 20);
  size({ width: 400 });
  expect(list().scrollTop).toBe(10 * tall() - 20);
  size({ width: 800 });
  expect(list().scrollTop).toBe(10 * tall() - 20);
});

it('stays where the chat itself went last, also without a scroll event in between', async () => {
  await show(40, 20);
  size({ width: 400 });
  expect(list().scrollTop).toBe(20 * tall());
  await show(41);
  size({ height: 200 });
  expect(toEnd()).toBe(0);
});

it('does not take the jump of a new size or a hidden chat for a move of the reader', async () => {
  await show(40);
  width = 400;
  list().dispatchEvent(new Event('scroll'));
  resized();
  expect(toEnd()).toBe(0);
  const before = list().scrollTop;
  size({ height: 0 });
  expect(list().scrollTop).toBe(before);
  size({ height: 300, width: 800 });
  expect(toEnd()).toBe(0);
});
