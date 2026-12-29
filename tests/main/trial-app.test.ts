import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import type { StudioStore } from '../../src/main/store';
import { TrialApps } from '../../src/main/trial-app';

const host = vi.hoisted(() => ({
  loaded: vi.fn(), stop: vi.fn(), remove: vi.fn(), start: vi.fn(), confirm: vi.fn(), shown: vi.fn(), destroyed: vi.fn(),
  current: 'saved', paused: false, submitted: vi.fn(),
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    dialog: { showMessageBox: host.confirm },
    BrowserWindow: class extends EventEmitter {
      destroyed = false;
      webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: vi.fn(),
        session: Object.assign(new EventEmitter(), {
          setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(), webRequest: { onBeforeRequest: vi.fn() },
        }),
      });
      loadURL() {
        host.loaded();
        return new Promise<void>((_, reject) => this.once('closed', () => reject(Error('closed'))));
      }
      show = host.shown;
      isDestroyed() { return this.destroyed; }
      destroy() { if (!this.destroyed) { this.destroyed = true; host.destroyed(); this.emit('closed'); } }
    },
  };
});
vi.mock('../../src/main/project-pause', () => ({ projectPauseRequested: () => host.paused }));
vi.mock('../../src/main/result-trial', () => ({
  lastResultTrial: () => ({ id: 'report', resultHead: '0123456789abcdef', feedbackSources: {} }),
}));
vi.mock('../../src/main/result-batch-worker', () => ({ batchWorker: host.submitted }));
vi.mock('../../src/main/result-batch', () => ({ scratch: () => ({ path: 'scratch', remove: host.remove }) }));
vi.mock('../../src/main/dev-environment', () => ({
  devEnvironmentProfile: () => ({ executable: 'node', args: ['app.cjs'], fingerprint: host.current }),
}));
vi.mock('../../src/main/trial-process', () => ({ checkTrialProfile: vi.fn(), startTrialProcess: host.start }));

function fixture() {
  vi.useFakeTimers();
  host.paused = false;
  host.current = 'saved';
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...descriptor, value: 'win32' });
  const parent = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isDestroyed: () => false });
  const apps = new TrialApps({} as StudioStore, async () => {}, () => parent as unknown as BrowserWindow);
  host.confirm.mockResolvedValue({ response: 1 });
  host.submitted.mockResolvedValue({ id: 'report', resultHead: '0123456789abcdef' });
  host.start.mockResolvedValue({ url: 'http://127.0.0.1:49157/', owns: async () => true,
    closed: new Promise(() => {}), stop: host.stop });
  const request = { id: 'report', projectId: 'local', language: 'en' as const };
  const open = () => apps.open(request);
  return { apps, open, parent, restore: () => Object.defineProperty(process, 'platform', descriptor) };
}
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it.each(['timeout', 'pause', 'profile', 'close'])('closes a pending page on %s and frees the trial once', async reason => {
  const { apps, open, parent, restore } = fixture();
  try {
    const ended = expect(open()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.loaded).toHaveBeenCalledOnce();
    await expect(open()).rejects.toThrow();
    if (reason === 'pause') host.paused = true;
    if (reason === 'profile') host.current = 'replacement';
    if (reason === 'close') parent.emit('closed');
    await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 15_001 : 1_201);
    expect(host.destroyed).toHaveBeenCalledOnce();
    await ended;
    expect(host.stop).toHaveBeenCalledOnce();
    expect(host.remove).toHaveBeenCalledOnce();
    expect(host.shown).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { apps.cancel(); restore(); }
});

it('does not prepare a copy on cancellation or after the approved profile was replaced', async () => {
  const { open, restore } = fixture();
  try {
    host.confirm.mockResolvedValueOnce({ response: 0 });
    await open();
    host.confirm.mockImplementationOnce(async () => { host.current = 'different'; return { response: 1 }; });
    await expect(open()).rejects.toThrow();
    expect(host.submitted).not.toHaveBeenCalled();
    expect(host.start).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { restore(); }
});
