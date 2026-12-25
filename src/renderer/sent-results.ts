import { boardPreferenceStorage } from './board-view-preference';

const KEY = 'branchloom.team.sent-results', KEPT = 200;
type Sent = Record<string, string>;

function all(): Sent {
  try {
    const saved: unknown = JSON.parse(boardPreferenceStorage()?.getItem(KEY) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.fromEntries(Object.entries(saved).filter(([, at]) => typeof at === 'string' && !Number.isNaN(Date.parse(at)))) : {};
  } catch { return {}; }
}

/** When the team server confirmed the result of this run. Only this device remembers it, so that nobody sends it twice. */
export const sentResult = (runId: string): string | undefined => all()[runId];

export function rememberSentResult(runId: string, at: string): void {
  const rows = Object.entries({ ...all(), [runId]: at }).sort(([, a], [, b]) => Date.parse(b) - Date.parse(a)).slice(0, KEPT);
  try { boardPreferenceStorage()?.setItem(KEY, JSON.stringify(Object.fromEntries(rows))); } catch { /* Without storage it is known until the card is closed. */ }
}
