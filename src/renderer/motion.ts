import { useSyncExternalStore } from 'react';
import './motion.css';

/** The one place that decides whether Branchloom moves things. The operating system always wins:
 * the switch in the settings can only turn motion off, never back on. */
const KEY = 'branchloom:reduce-motion';
const watchers = new Set<() => void>();
const system = () => typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-reduced-motion: reduce)');

function read() {
  try { return window.localStorage.getItem(KEY) === 'on'; } catch { return false; }
}
function apply() {
  if (typeof document === 'undefined') return;
  if (chosen) document.documentElement.dataset.motion = 'reduced';
  else delete document.documentElement.dataset.motion;
}
let chosen = typeof window !== 'undefined' && read();
apply();

export function setReduceMotion(reduce: boolean) {
  chosen = reduce;
  apply();
  try { if (reduce) window.localStorage.setItem(KEY, 'on'); else window.localStorage.removeItem(KEY); }
  catch { /* The choice applies until the app closes. */ }
  watchers.forEach(notify => notify());
}

const systemReducesMotion = () => system()?.matches === true;
/** For animations that are started by code. Styles use [data-motion='reduced'] and the media query. */
export const reducedMotion = () => chosen || systemReducesMotion();

export function watchMotion(notify: () => void) {
  const media = system();
  watchers.add(notify);
  media?.addEventListener?.('change', notify);
  return () => { watchers.delete(notify); media?.removeEventListener?.('change', notify); };
}

export const useReducedMotion = () => useSyncExternalStore(watchMotion, reducedMotion, () => false);
export const useSystemReducesMotion = () => useSyncExternalStore(watchMotion, systemReducesMotion, () => false);
