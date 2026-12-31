import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { holdMemberRun } from '../../src/main/device-runs';
import { KeepAwake, setKeepAwake } from '../../src/main/keep-awake';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';
import { askAboutLimitWait, openLimitWait, setLimitContinue } from '../../src/main/usage-limit-wait';

let store: StudioStore;
let awake: KeepAwake;
const system = { start: vi.fn(() => 7), stop: vi.fn() };
afterEach(() => { awake.dispose(); if (store.db.open) store.close(); vi.clearAllMocks(); vi.useRealTimers(); });

const MINUTE = 60_000;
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

it('blocks sleep while an agent works and for what follows its run, like the test of the card and the folder of the next one', () => {
  vi.useFakeTimers();
  store = new StudioStore(':memory:');
  setKeepAwake(store.db, true);
  awake = new KeepAwake(store.db, system, 1_000);
  expect(deviceRunOverview(store).keepAwake).toBe(true);
  expect(awake.active).toBe(false);
  const end = run();
  vi.advanceTimersByTime(3_000);
  end();
  vi.advanceTimersByTime(14 * MINUTE);
  expect(awake.active).toBe(true);
  // The next card starts and has the whole time again.
  const next = run();
  vi.advanceTimersByTime(2 * MINUTE);
  next();
  vi.advanceTimersByTime(14 * MINUTE);
  expect(system.start).toHaveBeenCalledExactlyOnceWith('prevent-app-suspension');
  expect(system.stop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2 * MINUTE);
  expect(system.stop).toHaveBeenCalledExactlyOnceWith(7);
  expect(awake.active).toBe(false);
});

/** A run that ended at its usage limit. The limit is over after so many hours. */
function atLimit(hours: number) {
  const agentId = store.agents().find(agent => agent.kind === 'codex')!.id, project = store.createProject({ name: 'Limit', path: tmpdir() });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Work' });
  const { id } = reserveCardSession(store, { agentId, cardId: card.id, codexThreadId: null });
  store.finishSession(id, 'stopped', null);
  openLimitWait(store, id, { reachedAt: new Date().toISOString(), reachedType: null,
    windows: [{ usedPercent: 100, minutes: 300, resetsAt: new Date(Date.now() + hours * 60 * MINUTE).toISOString() }] });
  return id;
}

it('stays awake through the night until a conversation goes on by itself after its usage limit', () => {
  vi.useFakeTimers();
  store = new StudioStore(':memory:');
  setKeepAwake(store.db, true);
  atLimit(4);
  awake = new KeepAwake(store.db, system, MINUTE);
  vi.advanceTimersByTime(4 * 60 * MINUTE);
  expect(system.start).toHaveBeenCalledOnce();
  expect(awake.active).toBe(true);
  // It cannot go on without a network. The computer does not wait for that without an end.
  vi.advanceTimersByTime(17 * MINUTE);
  expect(awake.active).toBe(false);
});

it.each(['a person has to decide', 'nothing goes on by itself'])('lets the computer sleep at a usage limit when %s', reason => {
  vi.useFakeTimers();
  store = new StudioStore(':memory:');
  setKeepAwake(store.db, true);
  const session = atLimit(4);
  if (reason === 'a person has to decide') askAboutLimitWait(store.db, session, 'changed');
  else setLimitContinue(store.db, false);
  awake = new KeepAwake(store.db, system, MINUTE);
  vi.advanceTimersByTime(60 * MINUTE);
  expect(system.start).not.toHaveBeenCalled();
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
