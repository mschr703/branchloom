import type { ExecFileOptions } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDisclosureCheckService } from '../../src/main/card-disclosure-check';
import { globalInboxItems } from '../../src/main/global-inbox';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { commit, finishedCard, put } from './finished-card';

/** A busy computer. After the first few answers each question to Git takes this long, but nobody waits for it here. */
const computer = vi.hoisted(() => ({ takes: 0, quick: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util'), run = promisify(real.execFile);
  return { ...real, execFile: Object.assign(real.execFile.bind(null), { [promisify.custom]: async (command: string, args: string[], { timeout, ...options }: ExecFileOptions) => {
    if (computer.quick-- <= 0 && timeout && computer.takes >= timeout) throw Object.assign(new Error('Git took too long'), { killed: true });
    return run(command, args, options);
  } }) };
});

let card: ReturnType<typeof finishedCard>;
let checks: CardDisclosureCheckService;
const onCard = () => checks.monitor({ cardId: card.cardId });
const hints = () => globalInboxItems(card.store).items.map(item => item.kind);

beforeEach(async () => {
  Object.assign(computer, { takes: 0, quick: 0 });
  card = finishedCard();
  checks = new CardDisclosureCheckService(card.store);
  checks.setMonitor({ projectId: card.projectId, enabled: true });
  await card.run(cwd => { put(cwd, 'settings.txt', 'key ghp_' + 'X'.repeat(25)); commit(cwd); });
  enqueueIntegration(card.store, card.cardId);
  expect(prepareIntegration(card.store, card.cardId).state).toBe('ready');
});
afterEach(() => { checks.dispose(); card.remove(); });

it('finds a key in the commits on a busy computer', async () => {
  computer.takes = 4_000;
  await checks.runNext();
  expect(await onCard()).toMatchObject({ result: { state: 'warning', findings: [{ category: 'credential', count: 1 }] } });
  expect(hints()).toContain('disclosure');
});

it.each([['before', 0], ['after', 2]])('says so when Git gives no answer %s the search', async (_, quick) => {
  Object.assign(computer, { takes: 60_000, quick });
  await checks.runNext();
  computer.takes = 0;
  expect(hints()).toContain('disclosure');
  expect(await onCard()).toMatchObject({ pending: false, result: { state: 'failed' } });
});

it('does not call a finding outdated only because Git gives no answer', async () => {
  await checks.runNext();
  computer.takes = 60_000;
  // The card says that it cannot read the state right now and asks again a little later.
  await expect(onCard()).rejects.toThrow('Git took too long');
  computer.takes = 0;
  expect(await onCard()).toMatchObject({ result: { state: 'warning' } });
});
