// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { readNotificationPreferences } from '../../src/renderer/notification-preferences';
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

const press = async (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
const openSettings = vi.fn();

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }) });
  Element.prototype.scrollIntoView = vi.fn();
  openSettings.mockReset();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<>
    <NotificationCenter onOpenSettings={openSettings} onOpenItem={vi.fn()} onOpenInbox={vi.fn()} /><ProjectSettingsView />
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

it('leads from the search to the first choice, and the bell follows it at once', async () => {
  await search('Ruhezeit');
  await press('[role="option"]');
  const panel = host.querySelector('#settings-panel-notices')!;
  expect(panel.hasAttribute('hidden')).toBe(false);
  expect(panel.querySelector('.notification-kinds')!.contains(document.activeElement)).toBe(true);
  expect(dialog()).toBeNull();
  const updates = [...panel.querySelectorAll('.notification-kinds label')].find(label => label.textContent === 'Verfügbare App-Updates')!.querySelector('input')!;
  await act(async () => updates.click());
  expect(updates.checked).toBe(false);
  expect(readNotificationPreferences(localStorage).updates).toBe(false);
});

it('leads from the bell to its settings and closes the list', async () => {
  await press('.notification-trigger');
  expect(dialog()!.querySelector('input')).toBeNull();
  await press('[aria-label="Mitteilungen anpassen"]');
  expect(openSettings).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
});
