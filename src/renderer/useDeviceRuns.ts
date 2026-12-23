import { useCallback, useEffect, useRef, useState } from 'react';
import type { DeviceRunOverview } from '../shared/device-runs';

const CHANGED = 'branchloom:device-runs-changed';

/** Reads the recorded state of this device while the window is visible. A failed reading keeps the last one.
 * Without an interval it reads once and again only after a change of the limit. */
export function useDeviceRuns(every?: number) {
  const [overview, setOverview] = useState<DeviceRunOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const read = window.studio?.deviceRuns;
    if (!read) return;
    const id = ++request.current;
    try {
      const next = await read();
      if (id === request.current) { setOverview(next); setFailed(false); }
    } catch { if (id === request.current) setFailed(true); }
  }, []);
  const accept = useCallback((next: DeviceRunOverview) => {
    request.current += 1; setOverview(next); setFailed(false);
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: next }));
  }, []);
  useEffect(() => {
    void load();
    const changed = (event: Event) => { request.current += 1; setOverview((event as CustomEvent<DeviceRunOverview>).detail); };
    window.addEventListener(CHANGED, changed);
    const unsubscribe = every ? window.studio?.onSessionEvent?.(event => { if (event.type === 'state') void load(); }) : undefined;
    const timer = every ? window.setInterval(() => { if (!document.hidden) void load(); }, every) : undefined;
    return () => { request.current += 1; window.removeEventListener(CHANGED, changed); unsubscribe?.(); window.clearInterval(timer); };
  }, [every, load]);
  return { overview, failed, accept, reload: load };
}
