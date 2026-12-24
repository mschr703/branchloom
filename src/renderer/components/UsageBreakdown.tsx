import { useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { formatUsageDuration, measuredUsage, type UsageMeasure } from '../usage-data';
import { displayDuration } from './activity-language';
import type { ChartGroup } from './UsageHistory';
import { exactNumber, money, shortNumber } from './usage-format';
import { usageText } from './usage-language';

const firstRows = 6;

/** The same runs, taken apart by one property. A row narrows everything else, and its colour is the one in the chart. */
export function UsageBreakdown<Key extends string>({ groups, measure, keys, value, labelOf, onKey, chosen, onChoose, onOpen, openLabel, measured }: {
  groups: readonly ChartGroup[]; measure: UsageMeasure;
  keys: readonly Key[]; value: Key; labelOf: (key: Key) => string; onKey: (key: Key) => void;
  /** The group that the filter already names. */
  chosen?: string; onChoose: (value: string | undefined) => void;
  onOpen?: (value: string) => (() => void) | undefined; openLabel?: (name: string) => string;
  /** Tokens and prices stay on the device of a run. They have no column where nobody can know them. */
  measured: boolean;
}) {
  const language = useUiLanguage();
  const [open, setOpen] = useState(false);
  const total = groups.reduce((sum, group) => sum + (measuredUsage(group, measure === 'rate' ? 'tokens' : measure) ?? 0), 0);
  const shown = open ? groups : groups.slice(0, firstRows);
  const missing = <span className="is-missing" title={usageText(language, 'notRecorded')}>–<span className="sr-only"> {usageText(language, 'notRecorded')}</span></span>;
  return <section className="usage-breakdown" aria-label={usageText(language, 'breakdown')}>
    <div className="usage-tabs" role="group" aria-label={usageText(language, 'breakdownBy')}>{keys.map(key =>
      <button type="button" key={key} aria-pressed={key === value} onClick={() => { setOpen(false); onKey(key); }}>{labelOf(key)}</button>)}</div>
    <table>
      <thead><tr><th scope="col">{labelOf(value)}</th><th scope="col">{usageText(language, 'runs')}</th>
        {measured && <><th scope="col">{usageText(language, 'tokens')}</th><th scope="col">{usageText(language, 'cost')}</th></>}
        <th scope="col">{usageText(language, 'runtime')}</th><th scope="col" className="is-share">{usageText(language, 'share')}</th></tr></thead>
      <tbody>{shown.map(group => {
        const amount = measuredUsage(group, measure === 'rate' ? 'tokens' : measure);
        const share = amount === null || !total ? null : amount / total;
        const tokens = measuredUsage(group, 'tokens');
        const go = onOpen?.(group.value);
        const active = chosen === group.value;
        return <tr key={group.value} data-active={active || undefined}>
          <th scope="row"><span>
            <i data-slot={group.slot ?? 'rest'} aria-hidden="true" />
            <button type="button" className="usage-group" aria-pressed={active} onClick={() => onChoose(active ? undefined : group.value)}
              title={active ? usageText(language, 'clearFilters') : usageText(language, 'showOnly', { n: group.name })}>{group.name}{active && <X size={14} aria-hidden="true" />}</button>
            {go && openLabel && <button type="button" className="usage-group-open" title={openLabel(group.name)} aria-label={openLabel(group.name)} onClick={go}><ArrowUpRight size={15} aria-hidden="true" /></button>}
          </span></th>
          <td data-label={usageText(language, 'runs')}>{exactNumber(group.runs, language)}
            {group.failed > 0 && <small>{usageText(language, 'failedShort', { n: exactNumber(group.failed, language) })}</small>}</td>
          {measured && <><td data-label={usageText(language, 'tokens')} title={tokens === null ? undefined : exactNumber(tokens, language)}>{tokens === null ? missing : shortNumber(tokens, language)}</td>
            <td data-label={usageText(language, 'cost')}>{group.cost ? money(group.cost.usd, language) : missing}</td></>}
          <td data-label={usageText(language, 'runtime')}>{group.unknownDurationCount === group.runs ? missing : displayDuration(formatUsageDuration(group.durationMs), language)}</td>
          <td className="is-share" data-label={usageText(language, 'share')}>{share === null ? missing : <div>
            <span className="usage-share" aria-hidden="true"><i data-slot={group.slot ?? 'rest'} style={{ width: `${share * 100}%` }} /></span>
            <span>{new Intl.NumberFormat(languageLocale(language), { style: 'percent' }).format(share)}</span></div>}</td>
        </tr>;
      })}</tbody>
    </table>
    {groups.length > firstRows && !open && <button type="button" className="usage-more-rows" onClick={() => setOpen(true)}>
      {usageText(language, 'moreRows', { n: exactNumber(groups.length - firstRows, language) })}</button>}
  </section>;
}
