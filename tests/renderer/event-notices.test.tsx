// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_KINDS, type EventNotice, type EventNoticeChange, type EventNoticePreferences, type EventNoticeSignal, type EventNoticeStatus,
  type EventNoticeTarget } from '../../src/shared/event-notices';
import type { GlobalInboxItem } from '../../src/shared/global-inbox';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { playNoticeSound } from '../../src/renderer/notice-sounds';
import { NotificationSettingsPlace } from '../../src/renderer/components/NotificationSettings';

vi.mock('../../src/renderer/notice-sounds', () => ({ playNoticeSound: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agentId = '66666666-6666-4666-8666-666666666666';
const off = (): EventNoticePreferences => ({ events: Object.fromEntries(EVENT_KINDS.map((kind) => [kind, { notify: false, sound: 'off' }])) as EventNoticePreferences['events'],
  volume: 60, quiet: { enabled: false, start: '22:00', end: '08:00' }, mutedAgentIds: [], language: 'de' });
const notice = (key: string, kind: EventNotice['kind'], open: Partial<EventNoticeTarget> = {}): EventNotice => ({ key, kind, projectName: 'Synthetic',
  title: `Card ${key}`, at: '2026-12-22T12:00:00.000Z', open: { kind: 'card', id: `card:${key}`, projectId: 'p', sourceId: key, ...open } });

let root: Root | undefined, status: EventNoticeStatus, inbox: GlobalInboxItem[];
let signal: (value: EventNoticeSignal) => void, clicked: (value: EventNoticeTarget | null) => void;
const save = vi.fn(async (change: EventNoticeChange) => {
  status = { ...status, preferences: { ...status.preferences, ...change, events: { ...status.preferences.events, ...change.events } } };
  return status;
});
const openItem = vi.fn();

beforeEach(() => {
  status = { preferences: off(), recent: [], failed: false };
  inbox = [];
  window.studio = { eventNotices: async () => status, saveEventNotices: save, globalInboxItems: async () => ({ items: inbox, hasMore: false, limitReached: false }),
    agents: async () => [], onEventNotice: (callback: typeof signal) => { signal = callback; return () => undefined; },
    onOpenEventNotice: (callback: typeof clicked) => { clicked = callback; return () => undefined; } } as never;
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); window.localStorage.clear(); vi.clearAllMocks(); });

async function show(language: 'de' | 'en' = 'de') {
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<><NotificationCenter onOpenItem={openItem} onOpenInbox={vi.fn()} language={language} /><NotificationSettingsPlace /></>));
}
const settings = () => document.querySelector<HTMLElement>('.event-notice-settings')!;
const row = (name: string) => [...document.querySelectorAll('.event-notice-settings tbody tr')].find((item) => item.querySelector('th')!.textContent === name)!;
const choose = async (element: HTMLSelectElement | HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const badge = () => document.querySelector('.notification-count')?.textContent ?? '';

describe('event notices in the notification centre', () => {
  it('offers a notice and a sound for every event and starts with all of them off', async () => {
    await show();
    const panel = settings();
    expect([...panel.querySelectorAll('tbody th')].map((item) => item.firstChild!.textContent)).toEqual(['Rückfrage von einem Agenten', 'Agentenlauf fehlgeschlagen',
      'Prüfung fehlgeschlagen', 'Ablauf wartet auf dich', 'Der Manager hat etwas gefunden', 'Agent ohne neue Ausgabe', 'Plan ist fertig', 'Karte ist frei', 'Agentenlauf beendet']);
    expect([...panel.querySelectorAll<HTMLInputElement>('tbody input')].every((item) => !item.checked)).toBe(true);
    expect([...panel.querySelectorAll<HTMLSelectElement>('tbody select')].every((item) => item.value === 'off')).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('saves one event without touching the others and plays the chosen sound once', async () => {
    await show();
    const target = row('Plan ist fertig');
    await act(async () => target.querySelector<HTMLInputElement>('input')!.click());
    expect(save).toHaveBeenLastCalledWith({ language: 'de', mutedAgentIds: [], events: { plan: { notify: true, sound: 'off' } } });
    await choose(target.querySelector('select')!, 'chord');
    expect(save).toHaveBeenLastCalledWith({ language: 'de', mutedAgentIds: [], events: { plan: { notify: true, sound: 'chord' } } });
    expect(playNoticeSound).toHaveBeenCalledTimes(1);
    expect(playNoticeSound).toHaveBeenCalledWith({ sound: 'chord', volume: 60 });
    expect(target.querySelector('input')!.checked).toBe(true);
    expect(row('Agentenlauf beendet').querySelector('input')!.checked).toBe(false);
  });

  it('names every control for screen readers', async () => {
    await show('en');
    const target = row('Plan is ready');
    expect(target.querySelector('input')!.getAttribute('aria-label')).toBe('Notification: Plan is ready');
    expect(target.querySelector('select')!.getAttribute('aria-label')).toBe('Sound: Plan is ready');
  });

  it('keeps the previous choice and says so when saving fails', async () => {
    await show();
    const panel = settings();
    save.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => row('Plan ist fertig').querySelector<HTMLInputElement>('input')!.click());
    expect(row('Plan ist fertig').querySelector('input')!.checked).toBe(false);
    expect(panel.querySelector('[role=alert]')!.textContent).toBe('Die Auswahl wurde nicht gespeichert. Bitte versuche es noch einmal.');
    await act(async () => row('Plan ist fertig').querySelector<HTMLInputElement>('input')!.click());
    expect(panel.querySelector('[role=alert]')).toBeNull();
  });

  it('shows quiet hours only when they are used and says while they apply', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 23, 0) });
    try {
      await show();
      const panel = settings();
      expect(panel.querySelectorAll('input[type=time]')).toHaveLength(0);
      await act(async () => panel.querySelector<HTMLInputElement>('.event-notice-quiet input')!.click());
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ quiet: { enabled: true, start: '22:00', end: '08:00' } }));
      expect(panel.textContent).toContain('Die Ruhezeit läuft gerade bis 08:00 Uhr.');
      await choose(panel.querySelectorAll<HTMLInputElement>('input[type=time]')[0]!, '23:30');
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ quiet: { enabled: true, start: '23:30', end: '08:00' } }));
      expect(panel.textContent).not.toContain('läuft gerade');
    } finally { vi.useRealTimers(); }
  });

  it('plays a sound and lists new events, without repeating work the inbox lists already', async () => {
    inbox = [{ id: 'qa:report', kind: 'qa', category: 'review', projectId: 'p', projectName: 'Synthetic', sourceId: 'x', title: 'Known check',
      detail: 'Failed', recordedAt: '2026-12-22T12:00:00.000Z' }];
    await show();
    expect(badge()).toBe('1');
    status = { ...status, recent: [notice('a', 'question'), notice('b', 'check', { kind: 'qa', id: 'qa:report' })] };
    await act(async () => signal({ sound: 'bell', volume: 40 }));
    expect(playNoticeSound).toHaveBeenCalledWith({ sound: 'bell', volume: 40 });
    expect(badge()).toBe('2');
    await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    const events = [...document.querySelectorAll<HTMLButtonElement>('.event-notice-item')];
    expect(events).toHaveLength(1);
    expect(events[0]!.textContent).toContain('Rückfrage von einem Agenten · Synthetic');
    expect(events[0]!.textContent).toContain('Card a');
    await act(async () => events[0]!.click());
    expect(openItem).toHaveBeenCalledWith({ kind: 'card', id: 'card:a', projectId: 'p', sourceId: 'a' });
    expect(badge()).toBe('1');
    await act(async () => signal({ sound: 'off', volume: 40 }));
    expect(badge()).toBe('1');
  });

  it('names a finished proposal of the manager in the language of the app', async () => {
    const proposal = (key: string, sourceId: string, projectName = 'Synthetic') => ({ ...notice(key, 'plan', { kind: 'proposal', id: 'proposal:' + key, sourceId }), title: '', projectName });
    status = { ...status, recent: [proposal('a', 'board'), proposal('b', 'ideas', '')] };
    await show('en');
    await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    expect([...document.querySelectorAll('.event-notice-item')].map((item) => [item.querySelector('.notification-item-meta span')!.textContent, item.querySelector('strong')!.textContent]))
      .toEqual([['Plan is ready · Synthetic', 'Organize board'], ['Plan is ready', 'Plan ideas']]);
  });

  it('leaves no empty line where the manager found something in a project or in the team chat', async () => {
    const report = (key: string, projectName: string, team?: object) => ({ ...notice(key, 'report', { kind: 'manager', id: key, sourceId: 'p', ...(team && { team }) }), title: '', projectName });
    status = { ...status, recent: [report('a', 'Synthetic'), report('b', '', { workspaceId: 'w', expectedMemberId: 'm' })] };
    await show();
    await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    expect([...document.querySelectorAll('.event-notice-item')].map((item) => [item.querySelector('.notification-item-meta span')!.textContent, item.querySelector('strong')!.textContent]))
      .toEqual([['Synthetic', 'Der Manager hat etwas gefunden'], ['Teamgespräch', 'Der Manager hat etwas gefunden']]);
  });

  it('opens the card from a clicked notification and the list when it stood for several events', async () => {
    status = { ...status, recent: [notice('a', 'question'), notice('b', 'question')] };
    await show();
    await act(async () => clicked(status.recent[0]!.open));
    expect(openItem).toHaveBeenCalledWith(status.recent[0]!.open);
    expect(badge()).toBe('1');
    expect(document.querySelector('.notification-panel')).toBeNull();
    await act(async () => clicked(null));
    expect(document.querySelectorAll('.event-notice-item')).toHaveLength(1);
  });

  it('marks all listed events as read at once', async () => {
    status = { ...status, recent: Array.from({ length: 7 }, (_, index) => notice(`n${index}`, 'done')) };
    await show();
    expect(badge()).toBe('7');
    await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
    expect(document.querySelectorAll('.event-notice-item')).toHaveLength(5);
    await act(async () => document.querySelector<HTMLButtonElement>('.event-notice-heading button')!.click());
    expect(badge()).toBe('');
    expect(document.querySelectorAll('.event-notice-item')).toHaveLength(0);
  });

  it('sends a changed language or muted agent only while an event is on', async () => {
    window.localStorage.setItem('branchloom:notification-preferences:v1', JSON.stringify({ mutedAgentIds: [agentId] }));
    await show('en');
    expect(save).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    status = { ...status, preferences: { ...off(), events: { ...off().events, done: { notify: true, sound: 'off' } } } };
    await show('en');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ language: 'en', mutedAgentIds: [agentId] });
  });

  it('says that the system refused the last notification', async () => {
    status = { ...status, failed: true };
    await show();
    const panel = settings();
    expect(panel.textContent).toContain('Der letzte Hinweis konnte nicht angezeigt werden.');
  });

  it('works without the desktop functions', async () => {
    window.studio = { globalInboxItems: async () => ({ items: [], hasMore: false, limitReached: false }) } as never;
    await show();
    expect(document.querySelector('.notification-kinds')).not.toBeNull();
    expect(document.querySelector('.event-notice-settings')).toBeNull();
  });
});
