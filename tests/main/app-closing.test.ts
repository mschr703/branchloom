import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ ipc: null as any, native: null as any }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  electron.ipc = new Emitter();
  return { app: { getLocale: () => 'de-DE' }, ipcMain: electron.ipc, dialog: { showMessageBox: (...args: any[]) => electron.native(...args) } };
});
import { AppClosing, askToClose, hasUnsaved } from '../../src/main/app-closing';

const later = () => new Promise(resolve => setImmediate(resolve));

function closing(agents: number, answer: () => Promise<boolean>) {
  const steps: string[] = [], state = { agents };
  const it = new AppClosing({ agents: () => state.agents, ask: vi.fn(async count => { steps.push(`ask ${count}`); return answer(); }),
    end: async () => { steps.push('end'); await later(); steps.push('ended'); }, quit: () => { steps.push(`quit ${it.mayClose()}`); } });
  return { it, steps, state };
}

it('closes at once and asks nobody while no agent runs', () => {
  const { it: app, steps } = closing(0, async () => false);
  expect(app.mayClose()).toBe(true);
  expect(steps).toEqual([]);
});

it('ends the agents first and only then closes by itself', async () => {
  const { it: app, steps } = closing(2, async () => true);
  expect(app.mayClose()).toBe(false);
  expect(app.decided).toBe(false);
  await vi.waitFor(() => expect(steps).toEqual(['ask 2', 'end', 'ended', 'quit true']));
  expect(app.decided).toBe(true);
});

it('stays open after a no, asks once at a time and again the next time', async () => {
  let answer!: (yes: boolean) => void;
  const { it: app, steps } = closing(1, () => new Promise(resolve => { answer = resolve; }));
  expect([app.mayClose(), app.mayClose()]).toEqual([false, false]);
  await later(); answer(false); await later();
  expect(steps).toEqual(['ask 1']);
  expect(app.decided).toBe(false);
  expect(app.mayClose()).toBe(false);
  expect(steps).toEqual(['ask 1', 'ask 1']);
});

it('closes even if ending the agents fails, and never asks before an update that found the device idle', async () => {
  const quit = vi.fn(), ask = vi.fn(async () => true);
  const failing = new AppClosing({ agents: () => 1, ask, end: async () => { throw new Error('offline'); }, quit });
  failing.mayClose(); await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
  const update = new AppClosing({ agents: () => 1, ask: vi.fn(async () => false), end: async () => undefined, quit });
  update.allow();
  expect(update.mayClose()).toBe(true);
});

const frame = {};
const page = Object.assign(new EventEmitter(), { mainFrame: frame, send: vi.fn() });
const window: any = { webContents: page, isDestroyed: () => false };
const reply = (answer: unknown, from: object = { sender: page, senderFrame: frame }, to = 'studio:close-answer') => electron.ipc.emit(to, from, answer);

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); page.send.mockClear(); electron.native = vi.fn(async () => ({ response: 1 })); });
afterEach(() => { for (const name of ['close', 'unsaved']) expect(electron.ipc.listenerCount(`studio:${name}-answer`)).toBe(0); vi.useRealTimers(); });

it.each([true, false])('lets the page ask and takes its answer %s', async answer => {
  const asked = askToClose(window, 3, () => false);
  expect(page.send).toHaveBeenCalledExactlyOnceWith('studio:close-asked', 3);
  reply(true, { sender: {}, senderFrame: frame }); reply(true, { sender: page, senderFrame: {} });
  reply(answer);
  expect(await asked).toBe(answer);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(electron.native).not.toHaveBeenCalled();
});

it('waits as long as the question of the page stands open', async () => {
  let open = false;
  const asked = askToClose(window, 1, () => open);
  open = true; await vi.advanceTimersByTimeAsync(60_000);
  expect(electron.native).not.toHaveBeenCalled();
  reply(true);
  expect(await asked).toBe(true);
});

it('lets the system ask when the page hangs or could not ask, with the safe answer first', async () => {
  electron.native = vi.fn(async () => ({ response: 0 }));
  const hanging = askToClose(window, 1, () => false);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await hanging).toBe(true);
  expect(electron.native).toHaveBeenCalledWith(window, expect.objectContaining({ message: 'Branchloom schließen?',
    detail: 'Ein Agent läuft noch und wird dabei beendet. Was er schon geändert hat, bleibt erhalten.', buttons: ['Beenden und schließen', 'Abbrechen'], defaultId: 1, cancelId: 1 }));
  electron.native.mockClear();
  const failed = askToClose(window, 2, () => false);
  reply(null);
  expect(await failed).toBe(true);
  expect(electron.native).toHaveBeenCalledOnce();
});

it.each([true, false])('asks the page before an update whether something is not saved, and believes only the page itself: %s', async answer => {
  const asked = hasUnsaved(window, () => false), to = 'studio:unsaved-answer';
  expect(page.send).toHaveBeenCalledExactlyOnceWith('studio:unsaved-asked');
  reply(!answer, { sender: {}, senderFrame: frame }, to); reply(!answer, { sender: page, senderFrame: {} }, to);
  reply(answer, undefined, to);
  expect(await asked).toBe(answer);
});

it.each([false, true])('does not let a page that hangs keep an update away, but one that waits for an answer: %s', async open => {
  const asked = hasUnsaved(window, () => open);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await asked).toBe(open);
});

it('does not put a second question behind one that is still open', async () => {
  expect(await askToClose(window, 1, () => true)).toBe(false);
  expect(page.send).not.toHaveBeenCalled();
});
