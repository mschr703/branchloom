import { useRef, useState, type KeyboardEvent } from 'react';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { axisTop, coveredRuns, formatUsageDuration, measuredUsage, type ProjectUsage, type UsageDay, type UsageGroup, type UsageMeasure, type UsagePeriod } from '../usage-data';
import { activityFormats, countLabel, displayDuration } from './activity-language';
import { barLabel, exactNumber, figureOf } from './usage-format';
import { usageText } from './usage-language';
import '../usage-history.css';

type Counted = Pick<UsageDay, 'runs' | 'tokens' | 'cost' | 'rate' | 'durationMs' | 'unknownDurationCount'>;

function describe(usage: Counted, measure: UsageMeasure, language: LanguagePreference): string {
  const runs = `${activityFormats[language].numbers.format(usage.runs)} ${countLabel(language, usage.runs, 'run')}`;
  if (measure === 'runs' || !usage.runs) return runs;
  const value = measuredUsage(usage, measure);
  const covered = coveredRuns(usage, measure);
  const figure = value === null ? usageText(language, 'notRecorded') : measure === 'cost' || measure === 'duration' ? `${usageText(language, measure)} ${figureOf(value, measure, language)}`
    : usageText(language, measure === 'rate' ? 'rateValue' : 'tokenValue', { n: exactNumber(value, language) });
  const basis = measure === 'rate' && value !== null
    ? usageText(language, 'rateBasis', { a: covered, b: usage.runs, d: displayDuration(formatUsageDuration(usage.rate!.durationMs), language) })
    : covered < usage.runs ? usageText(language, 'coveredShort', { a: covered, b: usage.runs }) : runs;
  return `${figure} · ${basis}`;
}

/** What one colour of the chart stands for. Without a slot the group is part of the rest. */
export interface ChartGroup extends UsageGroup { name: string; slot: number | null }

/** One bar per hour, day or week. Hatching marks what is missing, so a gap in the readings never looks like zero. */
export function UsageHistory({ usage, period, measure, groups, selected, onSelect }: {
  usage: ProjectUsage; period: UsagePeriod; measure: UsageMeasure;
  /** Runs by one property. A rate has no parts that add up, so it is drawn as one. */
  groups: readonly ChartGroup[];
  selected: string | null; onSelect: (day: string | null) => void;
}) {
  const language = useUiLanguage();
  const chart = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const text = (key: Parameters<typeof usageText>[1]) => usageText(language, key);
  const label = (day: UsageDay) => barLabel(day, period, language);
  const say = (day: UsageDay) => day.loaded === 'none' ? text('notLoaded')
    : describe(day, measure, language) + (day.loaded === 'part' ? ` · ${text('partLoaded')}` : '');
  // Hours and cents read better on the axis than round milliseconds and dollars.
  const unit = measure === 'cost' ? .01 : measure === 'duration' ? 60_000 : 1;
  const top = axisTop(Math.max(0, ...usage.days.map(day => (measuredUsage(day, measure) ?? 0) / unit))) * unit;
  const usable = usage.days.filter(day => day.runs > 0);
  const stop = usable.find(day => day.key === selected) ?? usable.at(-1);
  const read = usage.days.find(day => day.key === (pointed ?? selected));
  const incomplete = (day: UsageDay) => day.loaded !== 'all' || coveredRuns(day, measure) < day.runs;
  const focusDay = (key: string) => chart.current?.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)?.focus();
  const named = groups.filter(group => group.slot !== null);
  const rest = groups.filter(group => group.slot === null);
  const stacked = measure !== 'rate' && named.length > 0;
  const amount = (group: UsageGroup, key?: string) => {
    const part = key === undefined ? group : group.bars.get(key);
    return part ? measuredUsage(part, measure) ?? 0 : 0;
  };
  const restOf = (key?: string) => rest.reduce((sum, group) => sum + amount(group, key), 0);
  const parts = (key?: string) => [...named.map(group => ({ id: group.value, name: group.name, slot: String(group.slot), value: amount(group, key) })),
    ...(rest.length ? [{ id: '\u0000rest', name: rest.length === 1 ? rest[0]!.name : text('others'), slot: 'rest', value: restOf(key) }] : [])];
  const every = period === 1 ? 3 : period === 30 ? 5 : 1;

  function move(event: KeyboardEvent, key: string) {
    const at = usable.findIndex(day => day.key === key);
    const next = event.key === 'ArrowLeft' ? at - 1 : event.key === 'ArrowRight' ? at + 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? usable.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    if (usable[next]) focusDay(usable[next].key);
  }

  return <section className="usage-history" aria-label={text('days')}>
    <div className="usage-chart" ref={chart} role="group" aria-label={text('days')} onPointerLeave={() => setPointed(null)}>
      <span className="usage-axis is-top" aria-hidden="true">{figureOf(top, measure, language)}</span>
      {top > unit && <span className="usage-axis is-half" aria-hidden="true">{figureOf(top / 2, measure, language)}</span>}
      <span className="usage-axis is-base" aria-hidden="true">0</span>
      <div className="usage-bars" data-period={period}>{usage.days.map((day, index) => {
        const value = day.loaded === 'none' || !day.runs ? null : measuredUsage(day, measure);
        return <button type="button" className="usage-day" key={day.key} data-day={day.key} disabled={!day.runs}
          tabIndex={day.key === stop?.key ? 0 : -1} aria-pressed={day.key === selected} aria-label={`${label(day)}: ${say(day)}`}
          onClick={() => onSelect(day.key === selected ? null : day.key)} onKeyDown={event => move(event, day.key)}
          onPointerEnter={() => setPointed(day.key)} onFocus={() => setPointed(day.key)} onBlur={() => setPointed(null)}>
          <span className="usage-bar-track" aria-hidden="true">
            {incomplete(day) && <span className="usage-bar is-missing" />}
            {value !== null && <span className="usage-bar" style={{ height: `calc((100% - 12px) * ${value / top})` }}>
              {stacked && parts(day.key).filter(part => part.value > 0).reverse().map(part =>
                <i key={part.id} data-slot={part.slot} style={{ flexGrow: part.value }} />)}
            </span>}
          </span>
          {index % every === 0 && (index === usage.days.length - 1 || usage.days.length - 1 - index >= every || every === 1) || every > 1 && index === usage.days.length - 1
            ? <small>{barLabel(day, period, language, true)}</small> : null}
        </button>;
      })}</div>
    </div>
    <div className="usage-selection">
      <p className="usage-readout">{selected && !pointed ? `${usageText(language, 'selected', { n: read ? label(read) : '' })} · ` : read ? `${label(read)} · ` : ''}
        {read ? say(read) : describe({ ...usage, durationMs: usage.knownDurationMs }, measure, language)}</p>
      {selected && <button type="button" className="secondary-button small" onClick={() => { focusDay(selected); onSelect(null); }}>{text('wholePeriod')}</button>}
    </div>
    <ul className="usage-legend">
      {stacked && parts(read?.key).map(part => <li key={part.id}><i data-slot={part.slot} aria-hidden="true" /><span>{part.name}</span>
        <b>{figureOf(part.value, measure, language)}</b></li>)}
      {usage.days.some(incomplete) && <li className="is-note"><i className="usage-bar is-missing" aria-hidden="true" />{text(measure === 'runs' ? 'unreadLegend' : 'missingLegend')}</li>}
      {!selected && usable.length > 1 && <li className="is-note">{text('pickDay')}</li>}
    </ul>
  </section>;
}
