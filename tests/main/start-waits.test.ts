import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { cardRunGate } from '../../src/main/parallel-runs';
import { advanceStarts, endStartWait, startWhenFree, waitingStart } from '../../src/main/start-waits';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(() => { closeBoards(); vi.restoreAllMocks(); });

const settle = () => new Promise(resolve => setImmediate(resolve));

/** A person asks for the start of this card, as the button on the card does. */
function ask(f: Board, title: string, start?: () => Promise<unknown>) {
  const cardId = f.id(title);
  return startWhenFree(f.store, { cardId, agentId: f.codex.id, prompt: title }, start ?? (async () => f.runner.start({ cardId, agentId: f.codex.id, prompt: title, mode: 'one-shot', useWorktree: true })),
    projectId => { f.queue.resumeWaiting(); f.queue.onBoardChanged(projectId); });
}

describe('a start that waits for a free place', () => {
  it('goes before the next card of a running queue', async () => {
    const f = board({ cards: 5, capacity: 2 });
    f.start();
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    const asked = ask(f, 'Karte 5');
    expect(waitingStart(f.store, f.id('Karte 5'))).toMatchObject({ agentId: f.codex.id, prompt: 'Karte 5' });
    await f.succeed('Karte 1');
    await asked;
    expect(waitingStart(f.store, f.id('Karte 5'))).toBeUndefined();
    expect(f.running()).toEqual(['Karte 2', 'Karte 5']);
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 5', 'Karte 3']);
    expect(f.now().state).toBe('running');
  });

  it('keeps its place while the folder is still being prepared', async () => {
    const f = board({ cards: 4, capacity: 1 });
    f.start();
    let ready!: () => void;
    const asked = ask(f, 'Karte 4', async () => {
      await new Promise<void>(resolve => { ready = resolve; });
      return f.runner.start({ cardId: f.id('Karte 4'), agentId: f.codex.id, prompt: 'Karte 4', mode: 'one-shot', useWorktree: true });
    });
    await f.succeed('Karte 1');
    await settle();
    expect(f.running()).toEqual([]);
    expect(cardRunGate(f.store, f.id('Karte 3')).waitsForSlot).toBe(true);
    expect(cardRunGate(f.store, f.id('Karte 4')).canStart).toBe(true);
    ready(); await asked;
    expect(f.running()).toEqual(['Karte 4']);
  });

  it('leaves the card to the person when another place gets free in the meantime', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    let ready!: () => void;
    // Setting up the folder can take minutes, for example with a script of the project.
    const asked = ask(f, 'Karte 3', async () => {
      await new Promise<void>(resolve => { ready = resolve; });
      return f.runner.start({ cardId: f.id('Karte 3'), agentId: f.codex.id, prompt: 'Karte 3', mode: 'one-shot', useWorktree: true });
    });
    await f.succeed('Karte 1');
    await settle();
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 4']);
    ready(); await asked;
    expect(f.running()).toEqual(['Karte 4', 'Karte 3']);
  });

  it('lets two of them start in the order in which they were asked for', async () => {
    const f = board({ cards: 5, capacity: 1 });
    f.start();
    const first = ask(f, 'Karte 5'), second = ask(f, 'Karte 4');
    await f.succeed('Karte 1');
    await first;
    expect(f.running()).toEqual(['Karte 5']);
    expect(waitingStart(f.store, f.id('Karte 4'))).toBeDefined();
    await f.succeed('Karte 5');
    await second;
    expect(f.running()).toEqual(['Karte 4']);
  });

  it('starts nothing once the person stopped waiting', async () => {
    const f = board({ cards: 4, capacity: 1 });
    f.start();
    const start = vi.fn(), asked = ask(f, 'Karte 4', start);
    endStartWait(f.store, f.id('Karte 4'));
    expect(await asked).toBeNull();
    await f.succeed('Karte 1');
    expect(start).not.toHaveBeenCalled();
    expect(f.running()).toEqual(['Karte 2']);
  });

  it('gives the place to the queue when the start fails', async () => {
    const f = board({ cards: 4, capacity: 1 });
    f.start();
    const asked = ask(f, 'Karte 4', async () => { throw new Error('Synthetic start failure'); });
    const failed = expect(asked).rejects.toThrow('Synthetic start failure');
    await f.succeed('Karte 1');
    await failed;
    expect(f.running()).toEqual(['Karte 2']);
  });

  it('starts also after the queue was paused', async () => {
    const f = board({ cards: 4, capacity: 1 });
    f.start();
    const asked = ask(f, 'Karte 4');
    f.pause();
    // Pausing ends the agents of the queue. The app then says that places may be free.
    f.queue.resumeWaiting();
    await asked;
    expect(f.running()).toEqual(['Karte 4']);
    expect(f.now().state).toBe('paused');
  });

  it('waits for the limit of this computer too', async () => {
    const f = board({ cards: 4, capacity: 3 });
    f.start();
    setDeviceRunLimit(f.store.db, 3);
    const asked = ask(f, 'Karte 4');
    expect(waitingStart(f.store, f.id('Karte 4'))).toBeDefined();
    setDeviceRunLimit(f.store.db, 4);
    advanceStarts(f.store);
    await settle();
    // The project itself still has no place.
    expect(waitingStart(f.store, f.id('Karte 4'))).toBeDefined();
    await f.succeed('Karte 1');
    await asked;
    expect(f.running()).toEqual(['Karte 2', 'Karte 3', 'Karte 4']);
  });

  it('starts at once when a place is free, and refuses a second wait of the same card', async () => {
    const f = board({ cards: 3, capacity: 1 });
    await ask(f, 'Karte 1');
    expect(f.running()).toEqual(['Karte 1']);
    const asked = ask(f, 'Karte 2');
    await expect(ask(f, 'Karte 2')).rejects.toThrow('This card already waits for a free place.');
    endStartWait(f.store, f.id('Karte 2'));
    expect(await asked).toBeNull();
  });

  it('is gone after the app was opened again', () => {
    const f = board({ cards: 3, capacity: 1 });
    f.start();
    void ask(f, 'Karte 3');
    f.reopen();
    expect(waitingStart(f.store, f.id('Karte 3'))).toBeUndefined();
  });
});
