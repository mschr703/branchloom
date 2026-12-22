// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { findSettings } from '../../src/renderer/settings-search';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const search = async (value: string) => {
  const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const dialog = () => host.querySelector('.notification-panel');

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }) });
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<>
    <NotificationCenter onOpenItem={vi.fn()} onOpenInbox={vi.fn()} /><ProjectSettingsView />
  </>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals(); localStorage.clear();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

it('finds reminders and notices in every kind of project', () => {
  for (const source of ['none', 'local', 'linked', 'shared'] as const) for (const word of ['Mitteilungen', 'Ruhezeit', 'Erinnerung', 'Glocke', 'beendet', 'stumm']) {
    expect(findSettings(word, source, 'de')[0]).toMatchObject({ id: 'notifications', scope: 'device', place: 'Mitteilungen' });
  }
});

it('opens the notification settings themselves and hands the focus back on Escape', async () => {
  expect(dialog()).toBeNull();
  await search('Ruhezeit');
  const hit = host.querySelector<HTMLElement>('[role="option"]')!;
  await act(async () => {
    // A real click also sends mousedown, which closes an open panel.
    hit.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    hit.click();
  });
  const settings = dialog()!.querySelector('.notification-preferences')!;
  expect(document.activeElement).toBe(settings.querySelector('input'));
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('.notification-trigger'));
});

it('leaves the panel on its messages when it is opened with the bell', async () => {
  await act(async () => host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  expect(dialog()).toBeTruthy();
  expect(dialog()!.querySelector('.notification-preferences')).toBeNull();
});
