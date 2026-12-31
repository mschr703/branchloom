/**
 * One question at a time for each project. Whoever asks meanwhile shares the next one, which starts afterwards
 * and so knows everything that has changed until then.
 */
export function onePerProject<Store, Value>(ask: (store: Store, projectId: string) => Promise<Value>): (store: Store, projectId: string) => Promise<Value> {
  const busy = new Map<string, { now: Promise<Value>; next?: Promise<Value> }>();
  const start = (store: Store, projectId: string): Promise<Value> => {
    const turn = {} as { now: Promise<Value>; next?: Promise<Value> };
    busy.set(projectId, turn);
    return turn.now = ask(store, projectId).finally(() => { if (!turn.next) busy.delete(projectId); });
  };
  return (store, projectId) => {
    const turn = busy.get(projectId);
    if (!turn) return start(store, projectId);
    return turn.next ??= turn.now.then(() => undefined, () => undefined).then(() => start(store, projectId));
  };
}
