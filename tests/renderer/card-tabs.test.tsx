// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileText, MessageCircle } from 'lucide-react';
import { CardTabs } from '../../src/renderer/components/CardTabs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
let resize: () => void, width = 0;

function Card() {
  const [selected, setSelected] = useState('one');
  return <CardTabs label="Sections" more="More" selected={selected} onSelect={setSelected} tabs={[
    { id: 'one', label: 'One', icon: FileText, content: <input aria-label="note" /> },
    { id: 'two', label: 'Two', icon: MessageCircle, count: 2, countLabel: '2 open', content: <p>Second</p> },
    { id: 'three', label: 'Three', icon: FileText, news: 120, newsLabel: '120 new messages', content: null, empty: 'Nothing here' },
  ]} />;
}
beforeEach(async () => {
  width = 0;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.closest('.card-tabs-measure') ? (this.matches('.card-tabs-measure') ? 0 : 100) : this.matches('.card-tabs-bar') ? width : 0;
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<Card />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role=tab]')];
const shown = () => host.querySelector('[role=tabpanel]:not([hidden])')!;
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });

it('switches panels with pointer and arrow keys and keeps what someone typed', async () => {
  const note = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note, 'Draft');
  expect(tabs().map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
  await act(async () => tabs()[0]!.focus());
  await press('ArrowRight');
  expect(document.activeElement).toBe(tabs()[1]);
  expect(shown().textContent).toBe('Second');
  expect(shown().getAttribute('aria-labelledby')).toBe(tabs()[1]!.id);
  expect(tabs()[1]!.textContent).toContain('2 open');
  await press('End');
  expect(shown().textContent).toBe('Nothing here');
  await press('ArrowRight');
  expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('input')).toBe(note);
  expect(note.value).toBe('Draft');
});

it('moves tabs that do not fit into a menu and always keeps the open one visible', async () => {
  width = 230;
  await act(async () => resize());
  expect(tabs().map(tab => tab.firstElementChild!.nextSibling!.textContent)).toEqual(['One']);
  const more = host.querySelector<HTMLButtonElement>('.card-tabs-more > button')!;
  expect(more.getAttribute('aria-expanded')).toBe('false');
  await act(async () => more.click());
  const items = [...host.querySelectorAll<HTMLButtonElement>('.card-tabs-menu button')];
  expect(items.map(item => item.textContent)).toEqual(['Two22 open', 'Three99+120 new messages']);
  expect(document.activeElement).toBe(items[0]);
  await press('Escape');
  expect(host.querySelector('.card-tabs-menu')).toBeNull();
  expect(document.activeElement).toBe(more);
  await act(async () => more.click());
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.card-tabs-menu button')[1]!.click());
  expect(shown().textContent).toBe('Nothing here');
  expect(tabs()).toHaveLength(1);
  expect(tabs()[0]!.textContent).toBe('Three99+120 new messages');
  expect(document.activeElement).toBe(tabs()[0]);
  width = 400;
  await act(async () => resize());
  expect(tabs().map(tab => tab.textContent)).toEqual(['One', 'Two22 open', 'Three99+120 new messages']);
  expect(host.querySelector('.card-tabs-more')).toBeNull();
});

it('marks new messages behind a tab and says them aloud', () => {
  const tab = tabs()[2]!;
  expect(tab.querySelector('.chat-unread')?.textContent).toBe('99+');
  expect(tab.querySelector('.sr-only')?.textContent).toBe('120 new messages');
  expect(tabs()[0]!.querySelector('.chat-unread')).toBeNull();
});
