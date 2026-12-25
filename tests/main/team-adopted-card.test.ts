import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { changeCardWait } from '../../src/main/card-waits';
import { finishAdoptedCard, releaseBehind } from '../../src/main/team-adopted-card';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';

/** Nino finished „Route“. „Fahrplan“ and „Halte“ wait for it, on a real team server. */
async function team() {
  const f = await hostedProject(), next = f.create('Fahrplan'), other = f.create('Halte');
  for (const cardId of [next, other]) changeCardWait(f.store, { cardId, prerequisiteCardId: f.card, waits: true });
  const at = { credential: f.developer.credential, projectId: f.projectId, deviceId: randomUUID() };
  const reserve = (cardId = f.card) => reserveTeamMemberRun(f.store, { ...at, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true).run.id;
  const runId = reserve();
  claimTeamMemberRun(f.store, { ...at, runId }, true);
  reportTeamMemberRun(f.store, { ...at, runId, state: 'succeeded', exitCode: 0, changedPaths: ['src/route.ts'] });
  const board = async () => (await f.client().board({ ...f.scope(), cards: 'all' })), shown = async (id = f.card) => (await board()).cards.find(item => item.id === id)!;
  const stage = async (id = f.card) => { const { columns } = await board(), { columnId } = await shown(id); return columns.find(column => column.id === columnId)!.name; };
  return { ...f, store: f.store, next, other, reserve, shown, stage, rename: (from: string, to: string) => f.store.db.prepare('UPDATE columns SET name = ? WHERE project_id = ? AND name = ?').run(to, f.projectId, from) };
}

it('takes an adopted card to the finished ones, and what waits for it goes on once everybody starts from the new state', async () => {
  const f = await team();
  expect(await finishAdoptedCard(f.client(), f.scope(), f.card)).toBe('Done');
  expect(await f.stage()).toBe('Done');
  expect((await f.shown(f.next)).runGate?.canStart).toBe(false);

  await releaseBehind(f.client(), f.scope(), new Set([f.card]));
  for (const id of [f.next, f.other]) expect((await f.shown(id)).runGate).toMatchObject({ canStart: true, dependencies: [{ status: 'released', hand: { by: f.owner.id } }] });
  // A second time changes nothing.
  expect(await finishAdoptedCard(f.client(), f.scope(), f.card)).toBe('Done');
  await releaseBehind(f.client(), f.scope(), new Set([f.card]));
});

it('releases nothing behind a card that was finished another way', async () => {
  const f = await team(), poster = f.create('Plakat'), print = f.create('Druck');
  changeCardWait(f.store, { cardId: print, prerequisiteCardId: poster, waits: true });
  f.store.moveCard({ id: poster, columnId: f.store.snapshot(f.projectId).columns.find(column => column.name === 'Done')!.id });
  await finishAdoptedCard(f.client(), f.scope(), f.card);
  await releaseBehind(f.client(), f.scope(), new Set([f.card]));
  expect((await f.shown(print)).runGate).toMatchObject({ canStart: false, dependencies: [{ hand: { releasedAt: null } }] });
});

it('leaves a card where it is while somebody works on it or no column says that it is finished', async () => {
  const f = await team(), before = await f.stage();
  f.reserve();
  expect(await finishAdoptedCard(f.client(), f.scope(), f.card)).toBeNull(); expect(await f.stage()).toBe(before);

  const g = await team();
  g.rename('Done', 'Archiv');
  expect(await finishAdoptedCard(g.client(), g.scope(), g.card)).toBeNull(); expect(await g.stage()).toBe(before);
});

it('never makes an adoption fail', async () => {
  const f = await team(), remote = { board: async () => { throw new Error('The team server does not answer.'); }, moveCard: f.client().moveCard, releaseTeamCards: f.client().releaseTeamCards };
  expect(await finishAdoptedCard(remote as never, f.scope(), f.card)).toBeNull();
  await expect(releaseBehind(remote as never, f.scope(), new Set([f.card]))).resolves.toBeUndefined();
});
