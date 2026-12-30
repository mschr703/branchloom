/** After such a gap between two looks the computer has slept. */
const GAP = 3 * 60_000;

/**
 * Tells since when the computer has been awake again, as far as this app noticed. No agent can report while it sleeps, so that time says nothing about one.
 * Ask it at every look, because the gap between two of them is what shows the sleep.
 */
export function awakeTime(now: () => number): () => number {
  let looked = now(), awake = -Infinity;
  return () => {
    const time = now();
    if (time - looked > GAP) awake = time;
    looked = time;
    return awake;
  };
}
