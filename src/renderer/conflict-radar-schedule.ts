export const CONFLICT_RADAR_REFRESH_MS = 30_000;

/** One immediate check and a bounded interval while its caller is active. A check starts Git several times in every
 * card folder, so none runs while the window is out of sight. The missed one follows as soon as somebody is back.
 * After a check it rests three times as long as that took. At most one interval counts, the computer may have slept in between. */
export function startConflictRadarRefresh(running: boolean, check: () => unknown): () => void {
  if (!running) return () => undefined;
  let missed = false, rest = 0;
  let timer: ReturnType<typeof setInterval>;
  const look = () => {
    missed = document.hidden;
    const began = Date.now();
    if (missed || began < rest) return;
    const done = () => { rest = Date.now() + 3 * Math.min(Date.now() - began, CONFLICT_RADAR_REFRESH_MS); };
    void Promise.resolve(check()).then(done, done);
  };
  const begin = () => { look(); timer = globalThis.setInterval(look, CONFLICT_RADAR_REFRESH_MS); };
  const seen = () => {
    if (!missed || document.hidden) return;
    globalThis.clearInterval(timer);
    begin();
  };
  begin();
  document.addEventListener('visibilitychange', seen);
  return () => { globalThis.clearInterval(timer); document.removeEventListener('visibilitychange', seen); };
}
