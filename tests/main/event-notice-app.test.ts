import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const system = vi.hoisted(() => ({ supported: true, shown: [] as Array<{ options: Record<string, unknown>; emit(name: string): void }> }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Notification extends EventEmitter {
    static isSupported = () => system.supported;
    constructor(readonly options: Record<string, unknown>) { super(); }
    show() { system.shown.push(this as never); }
  }
  return { Notification };
});
import { createEventNotices } from '../../src/main/event-notice-app';
import { StudioStore } from '../../src/main/store';

let root = '', store: StudioStore, notices: ReturnType<typeof createEventNotices>;
const page = { isDestroyed: () => false, isMinimized: () => true, isFocused: vi.fn(() => false), restore: vi.fn(), show: vi.fn(), focus: vi.fn(),
  webContents: { send: vi.fn() } };
let project = '', column = '', agent = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-event-app-'));
  store = new StudioStore(join(root, 'studio.sqlite'));
  project = store.createProject({ name: 'Synthetic', path: root }).id;
  column = store.snapshot(project).columns[0]!.id; agent = store.snapshot(project).agents[0]!.id;
  notices = createEventNotices(store, root, () => page as never);
  notices.save({ language: 'en', events: { done: { notify: true, sound: 'bell' } } });
});
afterEach(() => { notices.dispose(); store.close(); rmSync(root, { recursive: true, force: true }); system.shown.length = 0; system.supported = true; vi.clearAllMocks(); });

function finish() {
  const card = store.createCard({ projectId: project, columnId: column, title: 'Secret card' });
  store.finishSession(store.createSession({ cardId: card.id, agentId: agent }).id, 'exited', 0);
  notices.look();
  return card.id;
}

describe('event notices in the desktop app', () => {
  it('shows a silent notification, plays its own sound in the window and opens the card after a click', () => {
    const cardId = finish(), session = store.latestSession(cardId)!.id;
    expect(system.shown[0]!.options).toEqual({ title: 'Agent run finished', body: 'Open Branchloom to see it.', silent: true });
    expect(page.webContents.send.mock.calls).toEqual([['studio:event-notice', { sound: 'bell', volume: 60 }]]);
    system.shown[0]!.emit('show');
    expect(notices.status().failed).toBe(false);
    system.shown[0]!.emit('close');
    system.shown[0]!.emit('click');
    expect(page.restore).toHaveBeenCalledOnce(); expect(page.show).toHaveBeenCalledOnce(); expect(page.focus).toHaveBeenCalledOnce();
    expect(page.webContents.send).toHaveBeenLastCalledWith('studio:open-event-notice',
      { kind: 'card', id: `look:${session}`, projectId: project, sourceId: cardId });
  });

  it('reports a notification the system refused or does not support', () => {
    finish();
    system.shown[0]!.emit('failed');
    expect(notices.status().failed).toBe(true);
    finish(); system.shown[1]!.emit('show');
    expect(notices.status().failed).toBe(false);
    system.supported = false;
    finish();
    expect(system.shown).toHaveLength(2);
    expect(notices.status().failed).toBe(true);
  });

  it('leaves the notification out while the window has the focus', () => {
    page.isFocused.mockReturnValueOnce(true);
    finish();
    expect(system.shown).toHaveLength(0);
    expect(page.webContents.send).toHaveBeenCalledOnce();
  });
});
