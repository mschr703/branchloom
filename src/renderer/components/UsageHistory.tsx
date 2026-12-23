import { useRef, useState, type KeyboardEvent } from 'react';
import { languageLocale, type LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { axisTop, formatUsageDuration, tokensPerHour, type ProjectUsage, type UsageDay, type UsagePeriod } from '../usage-data';
import { activityFormats, countLabel, displayDuration } from './activity-language';
import { usageText } from './usage-language';
import '../usage-history.css';

export type UsageMeasure = 'runs' | 'tokens' | 'rate';

type Counted = Pick<UsageDay, 'runs' | 'tokens' | 'rate'>;

/** Null means that nothing was measured. A measured zero stays a zero. */
function measured(usage: Counted, measure: UsageMeasure): number | null {
  if (measure === 'runs') return usage.runs;
  if (measure === 'rate') return tokensPerHour(usage.rate);
  return usage.tokens ? usage.tokens.inputTokens + usage.tokens.outputTokens : null;
}

function describe(usage: Counted, measure: UsageMeasure, language: LanguagePreference): string {
  const runs = `${activityFormats[language].numbers.format(usage.runs)} ${countLabel(language, usage.runs, 'run')}`;
  if (measure === 'runs' || !usage.runs) return runs;
  const value = measured(usage, measure);
  const covered = value === null ? 0 : measure === 'rate' ? usage.rate!.runs : usage.tokens!.measuredRuns;
  const figure = value === null ? usageText(language, 'notRecorded')
    : usageText(language, measure === 'rate' ? 'rateValue' : 'tokenValue', { n: activityFormats[language].numbers.format(value) });
  const basis = measure === 'rate' && value !== null
    ? usageText(language, 'rateBasis', { a: covered, b: usage.runs, d: displayDuration(formatUsageDuration(usage.rate!.durationMs), language) })
    : usageText(language, 'measured', { a: covered, b: usage.runs });
  return `${figure} · ${basis}`;
}

/** One bar per local day. Hatching marks what is missing, so a gap in the readings never looks like zero. */
export function UsageHistory({ usage, period, measure, onMeasure, selected, onSelect }: {
  usage: ProjectUsage; period: UsagePeriod; measure: UsageMeasure;
  /** Missing when runs are all there is to show. */
  onMeasure?: (measure: UsageMeasure) => void;
  selected: string | null; onSelect: (day: string | null) => void;
}) {
  const language = useUiLanguage();
  const chart = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const text = (key: Parameters<typeof usageText>[1]) => usageText(language, key);
  const label = (day: UsageDay) => activityFormats[language].shortDay.format(new Date(`${day.key}T12:00:00`));
  const say = (day: UsageDay) => day.loaded === 'none' ? text('notLoaded')
    : describe(day, measure, language) + (day.loaded === 'part' ? ` · ${text('partLoaded')}` : '');
  const top = axisTop(Math.max(0, ...usage.days.map(day => measured(day, measure) ?? 0)));
  const compact = new Intl.NumberFormat(languageLocale(language), { notation: top < 10_000 ? 'standard' : 'compact' });
  const usable = usage.days.filter(day => day.runs > 0);
  const stop = usable.find(day => day.key === selected) ?? usable.at(-1);
  const read = usage.days.find(day => day.key === (pointed ?? selected));
  const incomplete = (day: UsageDay) => {
    if (day.loaded !== 'all') return true;
    if (measure === 'runs') return false;
    return (measured(day, measure) === null ? 0 : measure === 'rate' ? day.rate!.runs : day.tokens!.measuredRuns) < day.runs;
  };
  const focusDay = (key: string) => chart.current?.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)?.focus();

  function move(event: KeyboardEvent, key: string) {
    const at = usable.findIndex(day => day.key === key);
    const next = event.key === 'ArrowLeft' ? at - 1 : event.key === 'ArrowRight' ? at + 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? usable.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    if (usable[next]) focusDay(usable[next].key);
  }

  return <section className="usage-history" aria-label={text('days')}>
    <div className="usage-section-head">
      {onMeasure ? <div className="usage-measure" role="group" aria-label={text('measure')}>{(['runs', 'tokens', 'rate'] as const).map(item =>
        <button type="button" key={item} aria-pressed={measure === item} onClick={() => onMeasure(item)}>{text(item)}</button>)}
      </div> : <h3>{text('days')}</h3>}
    </div>
    <div className="usage-chart" ref={chart} role="group" aria-label={text('days')} onPointerLeave={() => setPointed(null)}>
      <span className="usage-axis is-top" aria-hidden="true">{compact.format(top)}</span>
      {top > 1 && <span className="usage-axis is-half" aria-hidden="true">{compact.format(top / 2)}</span>}
      <span className="usage-axis is-base" aria-hidden="true">0</span>
      <div className="usage-bars" data-period={period}>{usage.days.map((day, index) => {
        const value = day.loaded === 'none' || !day.runs ? null : measured(day, measure);
        return <button type="button" className="usage-day" key={day.key} data-day={day.key} disabled={!day.runs}
          tabIndex={day.key === stop?.key ? 0 : -1} aria-pressed={day.key === selected} aria-label={`${label(day)}: ${say(day)}`}
          onClick={() => onSelect(day.key === selected ? null : day.key)} onKeyDown={event => move(event, day.key)}
          onPointerEnter={() => setPointed(day.key)} onFocus={() => setPointed(day.key)} onBlur={() => setPointed(null)}>
          <span className="usage-bar-track" aria-hidden="true">
            {incomplete(day) && <span className="usage-bar is-missing" />}
            {value !== null && <span className="usage-bar" style={{ height: `calc((100% - 12px) * ${value / top})` }} />}
          </span>
          {period === 7 || index % 6 === 0 || index === period - 1 ? <small>{label(day)}</small> : null}
        </button>;
      })}</div>
    </div>
    <div className="usage-selection">
      <p className="usage-readout">{selected && !pointed ? `${usageText(language, 'selected', { n: read ? label(read) : '' })} · ` : read ? `${label(read)} · ` : ''}
        {read ? say(read) : describe(usage, measure, language)}</p>
      {selected && <button type="button" className="secondary-button small" onClick={() => { focusDay(selected); onSelect(null); }}>{text('wholePeriod')}</button>}
    </div>
    <p className="usage-chart-note">
      {usage.days.some(incomplete) && <span className="usage-legend"><i className="usage-bar is-missing" aria-hidden="true" />
        {text(measure === 'runs' ? 'unreadLegend' : 'missingLegend')}</span>}
      {text(measure === 'rate' ? 'rateNote' : 'startNote')} {!selected && usable.length > 0 && text('pickDay')}</p>
  </section>;
}
