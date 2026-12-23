import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { useHistoryText } from './history-phrases-language';
import './changelog-commits.css';

/** A timestamp belongs to the source event. A review of a commit is not its Git commit time. */
export interface ChangelogRow {
  id: string;
  hash: string;
  at: string;
  title: string;
  terms: Array<string | null | undefined>;
  summary: ReactNode;
  badge?: ReactNode;
  open: () => void;
}

type Props = {
  items: ChangelogRow[];
  title: string;
  singular: string;
  scope?: ReactNode;
  searchHint: string;
  searchLabel?: string;
  searchable?: boolean;
  checkedAt: string;
  filter: string;
  empty: (searching: boolean) => string;
  searchNote?: string;
  children?: ReactNode;
};

const pageSize = 10;
const time = { hour: '2-digit', minute: '2-digit' } as const;
const day = { day: '2-digit', month: '2-digit' } as const;
const timestamp = { dateStyle: 'medium', timeStyle: 'short' } as const;

export function ChangelogList({ items, title, singular, scope, searchHint, searchable = true, searchLabel,
  checkedAt, filter, empty, searchNote, children }: Props) {
  const t = useHistoryText();
  const label = searchLabel ?? t('{0} suchen', title);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const focusRow = useRef<string | undefined>(undefined);
  useEffect(() => { setLimit(pageSize); }, [filter]);
  const search = query.trim().toLowerCase().replaceAll('\\', '/');
  const rows = search ? items.filter(row => [row.title, row.hash, ...row.terms]
    .some(term => term?.toLowerCase().includes(search))) : items;
  const checkedDay = new Date(checkedAt).toDateString();
  const remaining = rows.length - limit;

  return <section className="changelog-commits" aria-label={title}>
    <header className="changelog-commits-header">
      <h3>{title}</h3>
      {scope && <span className="changelog-commits-scope">{scope}</span>}
      {(searchable || query) && <label className="changelog-commits-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label={label} placeholder={label} value={query}
          autoComplete="off" title={searchHint}
          onChange={(event) => { setQuery(event.target.value); setLimit(pageSize); }} />
      </label>}
    </header>
    {rows.length ? <>
      <span className="sr-only" role="status">{rows.length} {rows.length === 1 ? singular : title}</span>
      <ol>{rows.slice(0, limit).map((row) => {
        const date = new Date(row.at);
        return <li key={row.id}>
          <button type="button" className="changelog-commits-row" data-commit={row.hash} aria-haspopup="dialog"
            ref={(button) => {
              if (button && focusRow.current === row.id) { focusRow.current = undefined; button.focus(); }
            }}
            onClick={row.open}>
            <time dateTime={row.at} title={t.date(row.at, timestamp)}>
              {date.toDateString() !== checkedDay && <span>{t.date(row.at, day)}</span>}
              {t.date(row.at, time)}
            </time>
            <span className="changelog-commits-rail" aria-hidden="true" />
            <span className="changelog-commits-message">
              <strong title={row.title}>{row.title}</strong>
              <small>{row.summary}</small>
            </span>
            {row.badge}
            <code title={row.hash}>{row.hash.slice(0, 7)}</code>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </li>;
      })}</ol>
      {remaining > 0 && <button type="button" className="changelog-commits-more" onClick={() => {
        focusRow.current = rows[limit]?.id;
        setLimit(limit + pageSize);
      }}><ChevronDown size={14} aria-hidden="true" />{t('Weitere {0} anzeigen ({1})', title, remaining)}</button>}
    </> : <p role="status">{empty(Boolean(search))}</p>}
    {search && searchNote && <p>{searchNote}</p>}
    {children}
  </section>;
}
