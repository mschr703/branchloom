// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFLICT_RADAR_REFRESH_MS, startConflictRadarRefresh } from '../../src/renderer/conflict-radar-schedule';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** Minimised, for example, and back again. */
const hide = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('open-card conflict polling', () => {
  it('runs immediately, no more than once per interval, and stops on drawer cleanup', () => {
    vi.useFakeTimers();
    const check = vi.fn();
    const stop = startConflictRadarRefresh(true, check);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS - 1);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS * 2);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('does not start checks for a stopped or absent session', () => {
    vi.useFakeTimers();
    const check = vi.fn();
    startConflictRadarRefresh(false, check)();
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS * 2);
    expect(check).not.toHaveBeenCalled();
  });

  it('rests while nobody sees the window and catches up once on return', () => {
    vi.useFakeTimers();
    const check = vi.fn();
    const stop = startConflictRadarRefresh(true, check);
    hide(true);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS * 5);
    expect(check).toHaveBeenCalledTimes(1);
    hide(false);
    expect(check).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS - 1);
    expect(check).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
    hide(true);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS * 2);
    hide(false);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('keeps its rhythm after a short look at another window', () => {
    vi.useFakeTimers();
    const check = vi.fn();
    const stop = startConflictRadarRefresh(true, check);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS / 2);
    hide(true);
    hide(false);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CONFLICT_RADAR_REFRESH_MS / 2);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });

  it('rests three times as long as the last check took', async () => {
    vi.useFakeTimers();
    let takes = 20_000;
    const check = vi.fn(() => new Promise<void>(done => { setTimeout(done, takes); }));
    const stop = startConflictRadarRefresh(true, check);
    await vi.advanceTimersByTimeAsync(CONFLICT_RADAR_REFRESH_MS * 2);
    expect(check).toHaveBeenCalledTimes(1);
    takes = 2_000;
    await vi.advanceTimersByTimeAsync(CONFLICT_RADAR_REFRESH_MS);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CONFLICT_RADAR_REFRESH_MS);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
  });

  it('goes on after the computer slept in the middle of a check', async () => {
    vi.useFakeTimers();
    const check = vi.fn(() => new Promise<void>(done => { setTimeout(() => { vi.setSystemTime(Date.now() + 8 * 3_600_000); done(); }, 1_000); }));
    const stop = startConflictRadarRefresh(true, check);
    await vi.advanceTimersByTimeAsync(CONFLICT_RADAR_REFRESH_MS * 4);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });

  it('waits for the window when an agent starts behind it, unless that agent has ended by then', () => {
    vi.useFakeTimers();
    hide(true);
    const check = vi.fn();
    startConflictRadarRefresh(true, check)();
    const stop = startConflictRadarRefresh(true, check);
    expect(check).not.toHaveBeenCalled();
    hide(false);
    expect(check).toHaveBeenCalledTimes(1);
    stop();
  });
});
