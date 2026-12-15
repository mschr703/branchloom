import { codexTokenUsage, type CodexTokenUsage } from '../shared/usage';

export interface TokenTotals {
  measuredRuns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReportedRuns: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
}

/** Call once per distinct stored run. Unknown cache contributes to neither side of the split. */
export function includeTokens(previous: TokenTotals | undefined, usage?: CodexTokenUsage | null): TokenTotals | undefined {
  if (!usage || !codexTokenUsage(usage.inputTokens, usage.cachedInputTokens, usage.outputTokens)) return previous;
  const counts = previous ?? { measuredRuns: 0, inputTokens: 0, outputTokens: 0,
    cacheReportedRuns: 0, cachedInputTokens: 0, uncachedInputTokens: 0 };
  counts.measuredRuns++;
  counts.inputTokens += usage.inputTokens;
  counts.outputTokens += usage.outputTokens;
  if (usage.cachedInputTokens != null) {
    counts.cacheReportedRuns++;
    counts.cachedInputTokens += usage.cachedInputTokens;
    counts.uncachedInputTokens += usage.inputTokens - usage.cachedInputTokens;
  }
  return counts;
}

const number = new Intl.NumberFormat('de-DE');
export function tokenDetails(tokens: TokenTotals | undefined, runs: number): string {
  if (!tokens) return 'Tokenverbrauch unbekannt';
  const { inputTokens, outputTokens, measuredRuns, cacheReportedRuns, cachedInputTokens, uncachedInputTokens } = tokens;
  const coverage = measuredRuns === runs ? '' : ` für ${measuredRuns} von ${runs} Läufen`;
  const split = !cacheReportedRuns ? 'Cache unbekannt'
    : `${number.format(cachedInputTokens)} aus Cache · ${number.format(uncachedInputTokens)} ohne Cache`;
  const cache = cacheReportedRuns && cacheReportedRuns < measuredRuns
    ? `Cache für ${cacheReportedRuns} von ${measuredRuns} Messungen bekannt · ${split}` : split;
  return `${number.format(inputTokens + outputTokens)} Token${coverage} · ${number.format(inputTokens)} Eingabe · ${number.format(outputTokens)} Ausgabe · ${cache}`;
}
