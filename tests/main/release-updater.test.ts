import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { beginModelCall } from '../../src/main/model-calls';
import { executePictures } from '../../src/main/picture-proposal';
import { executePlanner } from '../../src/main/workflow-planner';
import { ReleaseUpdateActivity, ReleaseUpdateController, type ReleaseUpdateBackend } from '../../src/main/release-updater';
import { releaseCopy } from '../../src/renderer/components/release-language';
import type { ReleaseUpdateState } from '../../src/shared/release-update';

function fixture(canInstall = () => true, unsaved?: () => Promise<boolean>) {
  const listeners: Record<string, ((value?: unknown) => void) | undefined> = {};
  const backend: ReleaseUpdateBackend = {
    check: vi.fn(async () => undefined),
    download: vi.fn(async () => undefined),
    install: vi.fn(),
    onAvailable: (callback) => { listeners.available = (value) => callback(value as string); },
    onCurrent: (callback) => { listeners.current = callback; },
    onProgress: (callback) => { listeners.progress = (value) => callback(value as number); },
    onError: (callback) => { listeners.error = (value) => callback(value as Error); },
  };
  const states: ReleaseUpdateState[] = [];
  const controller = new ReleaseUpdateController(backend, '0.1.0', (state) => states.push(state), canInstall, unsaved);
  return { backend, controller, states, emit: (event: string, value?: unknown) => listeners[event]?.(value) };
}

describe('release updates', () => {
  it('rechecks team workers after download and waits for cleanup even after cancellation', async () => {
    const activity = new ReleaseUpdateActivity();
    const workers = new Map<string, AbortController>();
    const worker = new AbortController();
    const item = fixture(() => activity.idle(workers));
    item.emit('available', '0.2.0');
    vi.mocked(item.backend.download).mockImplementationOnce(async () => { workers.set('run', worker); });
    expect((await item.controller.update()).phase).toBe('blocked');
    worker.abort();
    expect((await item.controller.update()).phase).toBe('blocked');
    workers.delete('run');
    expect(item.backend.install).not.toHaveBeenCalled();
    await item.controller.update();
    expect(item.backend.download).toHaveBeenCalledOnce();
    expect(item.backend.install).toHaveBeenCalledOnce();
  });

  it('covers planning preparation, detached planning and overlapping reviews until each finishes', async () => {
    const activity = new ReleaseUpdateActivity();
    const planning = { busy: false }, review = { busy: false };
    const item = fixture(() => activity.idle(new Map(), planning, review));
    item.emit('available', '0.2.0');
    let prepared!: () => void;
    const request = activity.invoke('projectPlanning', { action: 'start' }, async () => {
      await new Promise<void>(resolve => { prepared = resolve; });
      planning.busy = true;
    });
    expect((await item.controller.update()).phase).toBe('blocked');
    prepared();
    await request;
    expect((await item.controller.update()).phase).toBe('blocked');
    review.busy = true;
    planning.busy = false;
    expect((await item.controller.update()).phase).toBe('blocked');
    review.busy = false;
    expect(item.backend.install).not.toHaveBeenCalled();
    await item.controller.update();
    expect(item.backend.install).toHaveBeenCalledOnce();
  });

  it('tracks simultaneous QA requests independently through failures and ignores polling', async () => {
    const activity = new ReleaseUpdateActivity();
    const idle = () => activity.idle(new Map());
    expect(activity.invoke('projectPlanning', { action: 'status' }, idle)).toBe(true);
    expect(activity.invoke('releaseUpdateState', undefined, idle)).toBe(true);
    let finish!: () => void;
    const run = activity.invoke('runCardQa', {}, () => new Promise<void>(resolve => { finish = resolve; }));
    await expect(activity.invoke('runIntegrationTest', {}, () => { throw Error('failed'); })).rejects.toThrow('failed');
    expect(idle()).toBe(false);
    finish();
    await run;
    expect(idle()).toBe(true);
  });

  it('stays ready while an agent answers, whatever it was asked for', async () => {
    const activity = new ReleaseUpdateActivity();
    const item = fixture(() => activity.idle(new Map()));
    item.emit('available', '0.2.0');
    let answer!: ReturnType<typeof beginModelCall>;
    // The person goes on working during the download and asks the manager.
    vi.mocked(item.backend.download).mockImplementationOnce(async () => { answer = beginModelCall(); });
    expect((await item.controller.update()).phase).toBe('blocked');
    const other = beginModelCall();
    other.end(false, null);
    other.end(false, null);
    expect((await item.controller.update()).phase).toBe('blocked');
    expect(item.backend.install).not.toHaveBeenCalled();
    answer.end(true, null);
    await item.controller.update();
    expect(item.backend.download).toHaveBeenCalledOnce();
    expect(item.backend.install).toHaveBeenCalledOnce();
  });

  it('does not wait for an agent that could not even start', async () => {
    const activity = new ReleaseUpdateActivity();
    // Node refuses such an argument before there is a process.
    const call = { executable: process.execPath, args: ['\0'], cwd: tmpdir() };
    await expect(executePlanner({ ...call, outputPath: '' })).rejects.toThrow('null bytes');
    await expect(executePictures({ ...call, env: {}, stdin: '', signal: new AbortController().signal })).rejects.toThrow('null bytes');
    expect(activity.idle(new Map())).toBe(true);
  });

  it('names running work first, then points once to what is not saved in the window', async () => {
    let running = true;
    const unsaved = vi.fn(async () => true);
    const item = fixture(() => !running, unsaved);
    item.emit('available', '0.2.0');
    expect(await item.controller.update()).toMatchObject({ phase: 'blocked', message: releaseCopy.de.closeWork });
    running = false;
    expect(await item.controller.update()).toMatchObject({ phase: 'blocked', message: releaseCopy.de.unsaved });
    expect(item.backend.install).not.toHaveBeenCalled();
    // The person has read it and clicks again.
    unsaved.mockClear();
    await item.controller.update();
    expect(unsaved).not.toHaveBeenCalled();
    expect(item.backend.install).toHaveBeenCalledOnce();
  });

  it('does not restart when work begins or the person chooses Later while the window is asked', async () => {
    let running = false, answer!: (unsaved: boolean) => void;
    const item = fixture(() => !running, () => new Promise(resolve => { answer = resolve; }));
    item.emit('available', '0.2.0');
    const first = item.controller.update();
    await vi.waitFor(() => expect(answer).toBeDefined());
    running = true;
    answer(false);
    expect(await first).toMatchObject({ phase: 'blocked', message: releaseCopy.de.closeWork });
    running = false;
    const second = item.controller.update();
    item.controller.later();
    answer(false);
    expect((await second).phase).toBe('current');
    expect(item.backend.install).not.toHaveBeenCalled();
  });

  it('does not download or install when an update is merely found', async () => {
    const item = fixture();
    await item.controller.check();
    item.emit('available', '0.2.0');
    expect(item.controller.snapshot()).toMatchObject({ phase: 'available', availableVersion: '0.2.0' });
    expect(item.backend.download).not.toHaveBeenCalled();
    expect(item.backend.install).not.toHaveBeenCalled();
    await item.controller.update();
    expect(item.backend.download).toHaveBeenCalledTimes(1);
    expect(item.backend.install).toHaveBeenCalledTimes(1);
  });

  it('keeps Later passive through a repeated check for the same version', async () => {
    const item = fixture();
    item.emit('available', '0.2.0');
    item.controller.later();
    item.emit('available', '0.2.0');
    expect(item.controller.snapshot().phase).toBe('current');
    await item.controller.update();
    expect(item.backend.download).not.toHaveBeenCalled();
    item.emit('available', '0.3.0');
    expect(item.controller.snapshot()).toMatchObject({ phase: 'available', availableVersion: '0.3.0' });
  });

  it('keeps the downloaded update ready while work is running, then installs on another click', async () => {
    let idle = false;
    const item = fixture(() => idle);
    item.emit('available', '0.2.0');
    await item.controller.update();
    expect(item.controller.snapshot()).toMatchObject({ phase: 'blocked', availableVersion: '0.2.0' });
    expect(item.backend.install).not.toHaveBeenCalled();
    idle = true;
    await item.controller.update();
    expect(item.backend.download).toHaveBeenCalledTimes(1);
    expect(item.backend.install).toHaveBeenCalledTimes(1);
  });

  it('reports download progress and allows retry after a failure', async () => {
    const item = fixture();
    item.emit('available', '0.2.0');
    vi.mocked(item.backend.download).mockImplementationOnce(async () => {
      item.emit('progress', 37.6);
      throw new Error('Offline');
    });
    await item.controller.update();
    expect(item.states).toContainEqual(expect.objectContaining({ phase: 'downloading', percent: 38 }));
    expect(item.controller.snapshot().phase).toBe('error');
    expect(item.backend.install).not.toHaveBeenCalled();
    await item.controller.update();
    expect(item.backend.install).toHaveBeenCalledTimes(1);
  });

  it('labels an updater error after installation starts as an install failure', async () => {
    const item = fixture();
    item.emit('available', '0.2.0');
    await item.controller.update();
    expect(item.controller.snapshot().phase).toBe('installing');
    item.emit('error', new Error('Installer launch failed'));
    expect(item.controller.snapshot()).toMatchObject({
      phase: 'error',
      message: expect.stringContaining('Installation konnte nicht gestartet'),
    });
    await item.controller.update();
    expect(item.backend.download).toHaveBeenCalledTimes(1);
    expect(item.backend.install).toHaveBeenCalledTimes(2);
  });

  it('hides the update action for portable and source builds', async () => {
    const controller = new ReleaseUpdateController(null, '0.1.0', vi.fn(), () => true);
    await controller.check();
    expect(await controller.update()).toMatchObject({ phase: 'unsupported', availableVersion: null });
  });

  it.each([
    ['ENOTFOUND', 'Keine Verbindung'],
    ['GitHub API returned 429 rate limit', 'GitHub begrenzt'],
    ['404 release asset missing', 'Release-Daten fehlen'],
    ['invalid sha512 manifest', 'Release-Daten fehlen'],
  ])('shows a nonblocking update-check failure for %s and retries only on click', async (failure, message) => {
    const item = fixture();
    vi.mocked(item.backend.check).mockRejectedValueOnce(new Error(failure));
    await item.controller.check();
    expect(item.controller.snapshot()).toMatchObject({ phase: 'error', availableVersion: null, message: expect.stringContaining(message) });
    expect(item.backend.download).not.toHaveBeenCalled();
    expect(item.backend.install).not.toHaveBeenCalled();
    await item.controller.update();
    expect(item.backend.check).toHaveBeenCalledTimes(2);
    expect(item.controller.snapshot()).toMatchObject({ phase: 'current', availableVersion: null });
  });

  it('shows an updater error event during a check without a rejected promise', async () => {
    const item = fixture();
    vi.mocked(item.backend.check).mockImplementationOnce(async () => { item.emit('error', new Error('Offline')); });
    await item.controller.check();
    expect(item.controller.snapshot()).toMatchObject({ phase: 'error', availableVersion: null, message: expect.stringContaining('Keine Verbindung') });
    item.controller.later();
    expect(item.controller.snapshot().phase).toBe('current');
  });
});
