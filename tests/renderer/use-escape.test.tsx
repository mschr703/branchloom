// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useEscape } from '../../src/renderer/use-escape';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { document.body.innerHTML = ''; });

async function mount(open: boolean) {
  const close = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const Dialog = ({ shown }: { shown: boolean }) => { useEscape(shown, close); return null; };
  await act(async () => root.render(<Dialog shown={open} />));
  return { close, show: (shown: boolean) => act(async () => root.render(<Dialog shown={shown} />)), unmount: () => act(async () => root.unmount()) };
}
const press = (key = 'Escape', init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
};

it('closes on Escape only while the dialog is open', async () => {
  const f = await mount(false);
  press(); expect(f.close).not.toHaveBeenCalled();
  await f.show(true);
  press('Enter'); expect(f.close).not.toHaveBeenCalled();
  press(); expect(f.close).toHaveBeenCalledOnce();
  await f.unmount();
  press(); expect(f.close).toHaveBeenCalledOnce();
});

it('leaves the key to whatever lies on top', async () => {
  const f = await mount(true);
  const top = document.body.appendChild(document.createElement('dialog'));
  top.setAttribute('open', '');
  press(); expect(f.close).not.toHaveBeenCalled();
  // The chat beside the page is no layer above it.
  top.className = 'project-chat-layer';
  press(); expect(f.close).toHaveBeenCalledOnce();
  const taken = (event: Event) => event.preventDefault();
  document.body.addEventListener('keydown', taken);
  press(); expect(f.close).toHaveBeenCalledOnce();
  document.body.removeEventListener('keydown', taken);
  await f.unmount();
});
