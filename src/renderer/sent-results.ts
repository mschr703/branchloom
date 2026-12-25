import { boardPreferenceStorage } from './board-view-preference';

const KEPT = 200;
type Sent = Record<string, string>;

function all(key: string): Sent {
  try {
    const saved: unknown = JSON.parse(boardPreferenceStorage()?.getItem(key) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.fromEntries(Object.entries(saved).filter(([, at]) => typeof at === 'string' && !Number.isNaN(Date.parse(at)))) : {};
  } catch { return {}; }
}

function write(key: string, rows: [string, string][]): void {
  try { boardPreferenceStorage()?.setItem(key, JSON.stringify(Object.fromEntries(rows))); } catch { /* Without storage it is known until the card is closed. */ }
}

/** A time for each run that only this device remembers. */
function runTimes(key: string) {
  return { of: (runId: string): string | undefined => all(key)[runId],
    remember(runId: string, at: string): void {
      const rows = Object.entries({ ...all(key), [runId]: at }).sort(([, a], [, b]) => Date.parse(b) - Date.parse(a)).slice(0, KEPT);
      write(key, rows);
    },
    forget(runId: string): void { write(key, Object.entries(all(key)).filter(([id]) => id !== runId)); } };
}

/** When the team server confirmed the result of a run, so that nobody sends it twice. */
export const { of: sentResult, remember: rememberSentResult } = runTimes('branchloom.team.sent-results');
/** When the owner of a cloud project saw the result of an own run in the project. The team server does not hear about that. */
export const { of: adoptedRun, remember: rememberAdoptedRun, forget: forgetAdoptedRun } = runTimes('branchloom.team.adopted-runs');
