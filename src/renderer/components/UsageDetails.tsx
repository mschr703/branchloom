import type { ReactNode } from 'react';
import { MODEL_PRICES_AS_OF } from '../../shared/model-prices';
import type { LanguagePreference } from '../language';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { formatUsageDuration, type ModelCallTotals, type ProjectUsage } from '../usage-data';
import { activityText, displayDuration } from './activity-language';
import { exactNumber, shortNumber } from './usage-format';
import { usageText, type UsageTextKey } from './usage-language';

const percent = (value: number, language: LanguagePreference) => new Intl.NumberFormat(languageLocale(language), { style: 'percent' }).format(value);

/** What the runs reported and what Git shows. Lost events turn a figure into a lower bound, never into an estimate. */
export function UsageWork({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const { tokens, work, changes, time } = usage;
  const exact = (value: number) => exactNumber(value, language);
  const bound = (value: string, partial: boolean | number | undefined) => partial ? usageText(language, 'atLeast', { n: value }) : value;
  const average = (ms: number, runs: number) => displayDuration(formatUsageDuration(ms / runs), language);
  const cached = tokens?.cacheReportedRuns ? tokens : undefined;
  const unsplit = tokens ? tokens.inputTokens - tokens.cachedInputTokens - tokens.uncachedInputTokens : 0;
  const compared = changes?.comparedRuns ? changes : undefined;
  const figures: { key: UsageTextKey; value: ReactNode | null; basis?: string }[] = [
    { key: 'freshInput', value: cached ? shortNumber(cached.uncachedInputTokens, language) : null },
    { key: 'cacheRead', value: cached ? shortNumber(cached.cachedInputTokens, language) : null,
      basis: cached && cached.cachedInputTokens + cached.uncachedInputTokens > 0
        ? usageText(language, 'cacheShare', { n: percent(cached.cachedInputTokens / (cached.cachedInputTokens + cached.uncachedInputTokens), language) }) : undefined },
    { key: 'cacheWritten', value: work?.cacheWriteRuns ? shortNumber(work.cacheWriteTokens, language) : null },
    ...(unsplit > 0 ? [{ key: 'unsplitInput' as const, value: shortNumber(unsplit, language) }] : []),
    { key: 'output', value: tokens ? shortNumber(tokens.outputTokens, language) : null },
    ...(['commands', 'tools', 'fileChanges', 'subagents'] as const).map(key => ({ key, value: work ? bound(exact(work[key]), work.partialRuns) : null })),
    { key: 'changedFiles', value: compared ? bound(exact(compared.files), compared.partial) : null },
    { key: 'changedLines', value: compared ? <><span className="is-added">+{exact(compared.added)}</span> <span className="is-removed">−{exact(compared.removed)}</span></> : null },
    { key: 'averageActive', value: time?.activeRuns ? average(time.activeMs, time.activeRuns) : null },
    { key: 'averageWaiting', value: time?.waitingRuns ? average(time.waitingMs, time.waitingRuns) : null,
      basis: time?.waitingRuns ? usageText(language, 'runsWithQuestions', { n: exact(time.waitingRuns) }) : undefined },
  ];
  return <section className="usage-work" aria-label={usageText(language, 'details')}>
    <h3>{usageText(language, 'details')}</h3>
    <dl>{figures.map(({ key, value, basis }) => <div key={key} data-figure={key}><dt>{usageText(language, key)}</dt>
      <dd className={value === null ? 'is-missing' : undefined}>{value === null ? usageText(language, key === 'averageWaiting' && time ? 'noQuestion' : 'notRecorded') : value}</dd>
      {basis && <dd className="usage-basis">{basis}</dd>}</div>)}</dl>
  </section>;
}

/** Questions to a model that belong to no run. They stay out of every figure above. */
export function UsageCalls({ totals }: { totals: ModelCallTotals[] }) {
  const language = useUiLanguage();
  if (!totals.length) return null;
  return <section className="usage-calls" aria-label={usageText(language, 'calls')}>
    <h3>{usageText(language, 'calls')}</h3>
    <dl>{totals.map(({ purpose, calls, failed, tokens }) => <div key={purpose}><dt>{usageText(language, `${purpose}Calls`)}</dt>
      <dd>{exactNumber(calls, language)}</dd>
      <dd className="usage-basis">{[tokens ? usageText(language, 'tokenValue', { n: shortNumber(tokens.inputTokens + tokens.outputTokens, language) }) : usageText(language, 'tokensMissing'),
        failed > 0 && usageText(language, 'failedShort', { n: exactNumber(failed, language) })].filter(Boolean).join(' · ')}</dd></div>)}</dl>
  </section>;
}

/** Every limit of the figures in one place that stays closed until somebody wants to know. */
export function UsageMethod({ usage, own, measured, calls, notes = [] }: {
  usage: ProjectUsage; own: boolean;
  /** Tokens and prices are among the figures. */
  measured: boolean; calls: ModelCallTotals[]; notes?: string[];
}) {
  const language = useUiLanguage();
  const { tokens, cost, work, changes, time, runs } = usage;
  const exact = (value: number) => exactNumber(value, language);
  const priced = cost?.runs ?? 0;
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(MODEL_PRICES_AS_OF));
  const reading: [UsageTextKey, string[]][] = [
    ['tokens', [usageText(language, 'measured', { a: exact(tokens?.measuredRuns ?? 0), b: exact(runs) }) + '.', usageText(language, 'readingNote')]],
    ['cost', [usageText(language, 'costMethod', { d: date }), cost?.reportedRuns ? usageText(language, 'costReported', { n: exact(cost.reportedRuns) }) : '',
      priced < runs ? usageText(language, 'costMissing', { n: exact(runs - priced) }) : '']],
    ['rate', [usageText(language, 'rateNote')]],
  ];
  const lines: [UsageTextKey, string[]][] = own ? [
    ['runs', [usageText(language, 'startNote'), activityText[language].provenance]],
    ...reading,
    ['work', [usageText(language, 'counted', { a: exact(work?.countedRuns ?? 0), b: exact(runs) }) + '.', usageText(language, 'workNote'), usageText(language, 'compactionsMissing')]],
    ['changes', [usageText(language, 'compared', { a: exact(changes?.comparedRuns ?? 0), b: exact(runs) }) + '.', usageText(language, 'changesNote'),
      changes?.mixedRuns ? usageText(language, 'mixedNote', { n: exact(changes.mixedRuns) }) : '', changes?.uncounted ? usageText(language, 'uncountedNote') : '']],
    ['time', [usageText(language, 'measurable', { a: exact(time?.measuredRuns ?? 0), b: exact(runs) }) + '.', usageText(language, 'timeNote')]],
    ...(calls.length ? [['calls', [usageText(language, 'callsNote')]] as [UsageTextKey, string[]]] : []),
  ] : [['runs', [usageText(language, 'startNote'), ...notes]], ...(measured ? reading : [])];
  return <details className="usage-method"><summary>{usageText(language, 'method')}</summary>
    <dl>{lines.map(([key, parts]) => <div key={key}><dt>{usageText(language, key)}</dt><dd>{parts.filter(Boolean).join(' ')}</dd></div>)}</dl>
  </details>;
}
