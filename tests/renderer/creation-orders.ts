import type { CreationCall, CreationOrder, CreationsView, Suggestion } from '../../src/shared/creations';

let count = 0;
function drop(view: CreationsView, id: string | undefined): void {
  const left = <Entry extends CreationOrder>(list: Entry[] | undefined) => list?.filter(order => order.id !== id);
  const asking = left(view.asking), failed = left(view.failed);
  delete view.asking; delete view.failed;
  Object.assign(view, { ...(asking?.length && { asking }), ...(failed?.length && { failed }) });
}
/** Keeps the orders of a test the way the main process does. What comes of them is up to the test. */
export function takeOrder(view: CreationsView, call: CreationCall): void {
  if (call.action === 'cancel') drop(view, call.orderId);
  if (call.action !== 'draw') return;
  const origin = view.rounds.find(({ icons }) => icons.some(({ id }) => id === call.basis)), kept = view.collection.find(({ id }) => id === call.basis), needId = call.needId ?? origin?.needId;
  drop(view, call.again);
  view.asking = [...view.asking ?? [], { id: `order-${++count}`, kind: call.kind ?? 'icon', wish: origin?.wish ?? kept?.name ?? call.words, since: new Date().toISOString(),
    ...((origin || kept) && { change: call.words, basis: call.basis! }), ...(call.finer && { finer: true as const }), ...(origin && { of: origin.of ?? origin.id }), ...(needId && { needId }) }];
}
/** The agent is done, by default with what was asked for last. */
export function answer(view: CreationsView, icons: Suggestion[], { id, wish, change, of, needId, since } = view.asking!.at(-1)!): void {
  drop(view, id);
  view.rounds = [...view.rounds, { id, wish, since, at: new Date().toISOString(), icons, ...(change && { change }), ...(of && { of }), ...(needId && { needId }) }];
}
export function fail(view: CreationsView, failure: string, order = view.asking!.at(-1)!): void { drop(view, order.id); view.failed = [...view.failed ?? [], { ...order, failure }]; }
