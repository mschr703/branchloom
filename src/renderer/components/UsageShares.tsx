import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { ModelCall, ModelCallPurpose } from '../../shared/usage';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import type { UsagePeriod, UsageRun } from '../usage-data';
import { shareEvents, shareKeys, usageShares, type ShareKey } from '../usage-shares';
import { AGENT_KIND_NAMES, agentKindName } from './AgentIdentity';
import { usageText } from './usage-language';
import './usage-shares.css';

export function UsageShares({ runs, calls, now, period, day }: {
  runs: UsageRun[]; calls: ModelCall[]; now: number; period: UsagePeriod; day: string | null;
}) {
  const language = useUiLanguage(), locale = languageLocale(language);
  const [group, setGroup] = useState<ShareKey>('area');
  const [selected, setSelected] = useState<Partial<Record<ShareKey, string>>>({});
  const [count, setCount] = useState(8);
  const events = useMemo(() => shareEvents(runs, calls, now, period, day), [runs, calls, now, period, day]);
  const { rows, total, missing } = useMemo(() => usageShares(events, group, selected), [events, group, selected]);
  if (!events.length) return null;
  const format = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  function label(dim: ShareKey, key: string, name?: string) {
    if (!key) return usageText(language, 'unassignedShare');
    if (dim === 'area') return usageText(language, `${key as ModelCallPurpose | 'cards'}Calls`);
    if (dim === 'provider' && Object.hasOwn(AGENT_KIND_NAMES, key)) return agentKindName(key as keyof typeof AGENT_KIND_NAMES, language);
    if (dim === 'card' || dim === 'agent') return name ? `${name} · #${key.slice(0, 6)}` : '#' + key.slice(0, 8);
    return key;
  }
  function filter(dim: ShareKey, value?: string) {
    const next = { ...selected, [dim]: value };
    setSelected(next);
    setGroup(value === undefined ? dim : shareKeys.find(key => next[key] === undefined) ?? group);
    setCount(8);
  }
  return <details className="usage-shares">
    <summary>{usageText(language, 'tokenShares')}</summary>
    <div className="share-head">
      <strong>{rows.some(row => row.measured) ? format.format(total) : '—'} {usageText(language, 'tokens')}</strong>
      <select aria-label={usageText(language, 'tokenShares')} value={group} onChange={event => {
        setGroup(event.target.value as ShareKey); setCount(8);
      }}>{shareKeys.map(key => <option key={key} value={key}>{usageText(language, key)}</option>)}</select>
    </div>
    <p>{usageText(language, 'shareNote', { n: format.format(missing) })}</p>
    <div className="share-filters">{shareKeys.map(dim => {
      const key = selected[dim];
      if (key === undefined) return null;
      const name = events.find(event => event[dim] === key && (dim === 'agent' ? event.agentName : event.cardTitle));
      return <button key={dim} type="button" className="secondary-button small" onClick={() => filter(dim)}>
        {usageText(language, dim)} · {label(dim, key, dim === 'agent' ? name?.agentName : name?.cardTitle)} <X size={14} aria-hidden="true" />
      </button>;
    })}</div>
    {rows.slice(0, count).map(row => <button key={row.key} className="usage-share" type="button"
      aria-pressed={selected[group] === row.key} onClick={() => filter(group, selected[group] === row.key ? undefined : row.key)}>
      <span>{label(group, row.key, row.name)}</span><span>{row.measured ? format.format(row.tokens) : '—'}</span>
      <b>{total && row.measured ? percent.format(row.tokens / total) : '—'}</b>
    </button>)}
    {rows.length > count && <button className="secondary-button small" type="button" onClick={() => setCount(c => c + 30)}>
      {usageText(language, 'shareMore')}</button>}
  </details>;
}
