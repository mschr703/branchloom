const LOOK_MS = 50, LOOKS = 20;

/** Waits up to a second until the card on screen has left the revision that was turned down. */
export async function laterCard<T extends { revision: number }>(latest: { readonly current: T }, revision: number): Promise<T | null> {
  for (let look = 0; look < LOOKS; look++) {
    if (latest.current.revision !== revision) return latest.current;
    await new Promise(resolve => setTimeout(resolve, LOOK_MS));
  }
  return null;
}
