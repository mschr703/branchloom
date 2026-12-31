export const CONFLICT_RADAR_REFRESH_MS = 30_000;

/** One immediate check and a bounded interval while its caller is active. A check starts Git several times in every
 * card folder, so none runs while the window is out of sight. The missed one follows as soon as somebody is back. */
export function startConflictRadarRefresh(running: boolean, check: () => void): () => void {
  if (!running) return () => undefined;
  let missed = false;
  let timer: ReturnType<typeof setInterval>;
  const look = () => { missed = document.hidden; if (!missed) check(); };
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
