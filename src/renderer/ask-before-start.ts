import { useSyncExternalStore } from 'react';

const KEY = 'branchloom:ask-before-start';
const CHANGED = 'branchloom:ask-before-start-changed';

/** The choice stays in this window profile, like the jump to open questions. */
export function askBeforeStart(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setAskBeforeStart(enabled: boolean): void {
  try { if (enabled) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'off'); } catch { return; }
  window.dispatchEvent(new Event(CHANGED));
}
function subscribe(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  return () => window.removeEventListener(CHANGED, changed);
}
/** Whether the manager may look at a card that says little before an agent begins. */
export const useAskBeforeStart = (): boolean => useSyncExternalStore(subscribe, askBeforeStart, () => true);
