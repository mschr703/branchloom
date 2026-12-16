import { expect, it, vi } from 'vitest';

vi.mock('electron', () => { throw new Error('Coordinator imported the desktop browser.'); });
vi.mock('node-pty', () => { throw new Error('Coordinator imported the desktop terminal.'); });

it('can load the coordinator and open its database without a desktop runtime', async () => {
  const { COORDINATOR_API_VERSION, StudioStore, DatabaseSync } = await import('../../src/main/coordinator-runtime');
  expect(COORDINATOR_API_VERSION).toBe(1);
  const store = new StudioStore(':memory:');
  try {
    expect(store.db).toBeInstanceOf(DatabaseSync);
    const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    expect(tables).toEqual(expect.arrayContaining([
      { name: 'design_selections' }, { name: 'bug_scenarios' }, { name: 'bug_scenario_runs' },
    ]));
  } finally { store.close(); }
});
