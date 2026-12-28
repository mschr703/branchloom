import type { ProviderUsage } from './team-providers';

export interface ReserveChoice { fiveHours: number; week: number }
export interface ReserveDetails { choice: ReserveChoice; reading: ProviderUsage | null; blocked: 'low' | 'unknown' | null }
export const readingLifetime = 15 * 60_000;

export function reserveBlock(choice: ReserveChoice, reading: ProviderUsage | null, now: number): ReserveDetails['blocked'] {
  const age = now - Date.parse(reading?.measuredAt ?? '');
  let unknown = false;
  for (const [minutes, minimum] of [[300, choice.fiveHours], [10080, choice.week]] as const) {
    if (!minimum) continue;
    const windows = reading?.windows.filter(row => row.minutes === minutes) ?? [];
    const row = windows[0];
    if (windows.length !== 1 || !row || !(age >= 0 && age <= readingLifetime) ||
        !(Date.parse(row.resetsAt) > now) || !(row.leftPercent >= 0 && row.leftPercent <= 100)) unknown = true;
    else if (row.leftPercent < minimum) return 'low';
  }
  return unknown ? 'unknown' : null;
}
