import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recoverWindow } from '../../src/main/window-recovery';

const page = () => Object.assign(new EventEmitter(), { reload: vi.fn(), isDestroyed: vi.fn(() => false) });
const crash = (contents: EventEmitter, reason = 'crashed') => contents.emit('render-process-gone', {}, { reason, exitCode: 1 });

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each(['crashed', 'oom', 'killed', 'abnormal-exit'])('loads the window again after %s', reason => {
  const contents = page(); recoverWindow(contents as never);
  crash(contents, reason);
  vi.advanceTimersByTime(0);
  expect(contents.reload).toHaveBeenCalledOnce();
});

it('leaves a window alone that ended as planned or is already gone', () => {
  const contents = page(); recoverWindow(contents as never);
  crash(contents, 'clean-exit');
  vi.advanceTimersByTime(120_000);
  contents.isDestroyed.mockReturnValue(true);
  crash(contents);
  vi.advanceTimersByTime(120_000);
  expect(contents.reload).not.toHaveBeenCalled();
});

it('waits longer while the window keeps failing and starts over after a calm time', () => {
  const contents = page(); recoverWindow(contents as never);
  for (const [index, pause] of [0, 5_000, 30_000, 60_000, 60_000].entries()) {
    crash(contents);
    if (pause) { vi.advanceTimersByTime(pause - 1); expect(contents.reload).toHaveBeenCalledTimes(index); }
    vi.advanceTimersByTime(1);
    expect(contents.reload).toHaveBeenCalledTimes(index + 1);
  }
  vi.advanceTimersByTime(10 * 60_000);
  crash(contents);
  vi.advanceTimersByTime(0);
  expect(contents.reload).toHaveBeenCalledTimes(6);
});
