import { useUiLanguage } from '../ui-language';
import { languageLocale, type LanguagePreference } from '../language';
import { coveredRuns, measuredUsage, type ProjectUsage, type UsageMeasure, type UsagePeriod } from '../usage-data';
import { exactNumber, figureOf } from './usage-format';
import { usageText } from './usage-language';

/** Only two measured periods can be compared. Without a figure before, nothing is said about a change. */
function changeText(now: number | null, before: number | null, period: UsagePeriod, language: LanguagePreference): string {
  if (now === null || !before) return '';
  const change = Math.round((now / before - 1) * 100);
  if (!change) return usageText(language, 'sameAsBefore');
  const n = new Intl.NumberFormat(languageLocale(language), { style: 'percent', signDisplay: 'exceptZero' }).format(change / 100);
  return usageText(language, period === 1 ? 'changeToday' : 'change', { n });
}

function Sparkline({ values }: { values: (number | null)[] }) {
  const top = Math.max(...values.map(value => value ?? 0));
  if (!top) return <span className="usage-spark" aria-hidden="true" />;
  return <svg className="usage-spark" viewBox={`0 0 ${values.length * 4} 24`} preserveAspectRatio="none" aria-hidden="true">
    {values.map((value, index) => value ? <rect key={index} x={index * 4 + .5} width={3} y={24 - Math.max(1.5, value / top * 24)} height={Math.max(1.5, value / top * 24)} /> : null)}
  </svg>;
}

/** The figures at a glance. The chosen one is also what the chart and the breakdown show. */
export function UsageTiles({ usage, previous, period, measures, measure, onMeasure }: {
  usage: ProjectUsage; previous: ProjectUsage | null; period: UsagePeriod;
  measures: readonly UsageMeasure[]; measure: UsageMeasure; onMeasure: (measure: UsageMeasure) => void;
}) {
  const language = useUiLanguage();
  return <div className="usage-tiles" role="group" aria-label={usageText(language, 'figures')}>{measures.map(item => {
    const total = { ...usage, durationMs: usage.knownDurationMs };
    const value = measuredUsage(total, item);
    const covered = coveredRuns(total, item);
    const notes = item === 'runs' ? [
      usage.failed > 0 && usageText(language, 'failedShort', { n: exactNumber(usage.failed, language) }),
      usage.active > 0 && usageText(language, 'activeShort', { n: exactNumber(usage.active, language) }),
    ] : [value !== null && covered < usage.runs && usageText(language, 'coveredShort', { a: exactNumber(covered, language), b: exactNumber(usage.runs, language) })];
    return <button type="button" className="usage-tile" data-measure={item} key={item} aria-pressed={measure === item} onClick={() => onMeasure(item)}>
      <span className="usage-tile-label">{usageText(language, item)}</span>
      <strong className={value === null ? 'is-missing' : undefined} title={value === null || item === 'cost' || item === 'duration' ? undefined : exactNumber(value, language)}>
        {value === null ? usageText(language, 'notRecorded') : figureOf(value, item, language)}</strong>
      <Sparkline values={usage.days.map(day => day.runs ? measuredUsage(day, item) : null)} />
      <small>{changeText(value, previous && measuredUsage({ ...previous, durationMs: previous.knownDurationMs }, item), period, language)}</small>
      <small>{notes.filter(Boolean).join(' · ')}</small>
    </button>;
  })}</div>;
}
