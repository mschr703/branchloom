import { lazy } from 'react';

// Activity, card and project terminals share one on-demand import, including xterm's styles.
export const SessionTerminal = lazy(async () => ({ default: (await import('./SessionTerminal')).SessionTerminal }));
