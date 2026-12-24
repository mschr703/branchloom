import { afterEach, expect, it, vi } from 'vitest';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { holdMemberRun } from '../../src/main/device-runs';
import { KeepAwake, setKeepAwake } from '../../src/main/keep-awake';
import { StudioStore } from '../../src/main/store';

let store: StudioStore;
let awake: KeepAwake;
const system = { start: vi.fn(() => 7), stop: vi.fn() };
afterEach(() => { awake.dispose(); if (store.db.open) store.close(); vi.clearAllMocks(); vi.useRealTimers(); });

const run = () => holdMemberRun(store.db, { workspaceId: 'w', projectId: 'p', cardId: 'c' });

it('leaves the computer alone until it is switched on', () => {
  store = new StudioStore(':memory:');
  awake = new KeepAwake(store.db, system);
  run();
  awake.check();
  expect(deviceRunOverview(store).keepAwake).toBe(false);
  expect(system.start).not.toHaveBeenCalled();
  for (const value of [null, 1, 'true', undefined]) expect(() => setKeepAwake(store.db, value as unknown as boolean)).toThrow('Ungültige');
});

it('blocks sleep exactly while an agent works', () => {
  vi.useFakeTimers();
  store = new StudioStore(':memory:');
  setKeepAwake(store.db, true);
  awake = new KeepAwake(store.db, system, 1_000);
  expect(deviceRunOverview(store).keepAwake).toBe(true);
  expect(awake.active).toBe(false);
  const end = run();
  vi.advanceTimersByTime(3_000);
  expect(system.start).toHaveBeenCalledExactlyOnceWith('prevent-app-suspension');
  end();
  vi.advanceTimersByTime(1_000);
  expect(system.stop).toHaveBeenCalledExactlyOnceWith(7);
  expect(awake.active).toBe(false);
});

it('releases the block when it is switched off, when the app ends and when the data is closed', () => {
  store = new StudioStore(':memory:');
  setKeepAwake(store.db, true);
  run();
  awake = new KeepAwake(store.db, system);
  setKeepAwake(store.db, false); awake.check();
  expect(system.stop).toHaveBeenCalledTimes(1);
  setKeepAwake(store.db, true); awake.check();
  store.close(); awake.check();
  expect(system.stop).toHaveBeenCalledTimes(2);
  awake.dispose();
  expect(system.stop).toHaveBeenCalledTimes(2);
});
