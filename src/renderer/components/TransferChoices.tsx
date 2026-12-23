import { useState } from 'react';
import type { TransferChoice } from '../../shared/team-plan-transfer';
import { useUiLanguage } from '../ui-language';
import { transferChoiceText } from './transfer-choice-language';
import './transfer-choices.css';

const pageSize = 60;

export function TransferChoices({ choices, selected, locked, dirty, onChange, onReview }: {
  choices: TransferChoice[];
  selected: Set<string>;
  locked: boolean;
  dirty: boolean;
  onChange(next: Set<string>): void;
  onReview(): void;
}) {
  const language = useUiLanguage();
  const t = transferChoiceText(language);
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const label = (item: TransferChoice) => item.withheld ? t('restricted') : item.attachment ? t('placeholder')
    : [item.title, item.endpoints?.map(name => name || '…').join(' → ')].filter(Boolean).join(' · ');
  const place = (item: TransferChoice) => item.path ? ['Whiteboard', ...item.path.map(name => name || '…')].join(' › ') : '';
  const needle = search.trim().toLocaleLowerCase(language);
  const filtered = !needle ? choices : choices.filter(item =>
    [t(item.kind), label(item), place(item)].join(' ').toLocaleLowerCase(language).includes(needle));
  const missing = (item: TransferChoice) => item.requires?.some(id => !selected.has(id)) === true;
  function toggle(item: TransferChoice) {
    if (locked) return;
    const next = new Set(selected);
    if (!next.delete(item.id)) {
      if (item.withheld || missing(item)) return;
      next.add(item.id);
    } else {
      // Leaving out a sub-board leaves out everything below it. A Set also visits what is added on the way.
      const gone = new Set([item.id]);
      for (const id of gone) for (const other of choices) if (other.requires?.includes(id)) gone.add(other.id);
      for (const id of gone) next.delete(id);
    }
    onChange(next);
  }
  return <section className="transfer-choices" aria-label={t('title')}>
    <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{t('title')} · {t('selected')} {selected.size} / {choices.length}</summary>
      {expanded && <>
        {choices.length > pageSize && <label>{t('search')}<input type="search" value={search}
          onChange={event => { setPage(0); setSearch(event.currentTarget.value); }} /></label>}
        <div className="transfer-choice-list">
          {filtered.slice(page * pageSize, (page + 1) * pageSize).map((item, index) => {
            const checked = selected.has(item.id);
            return <label key={item.id}>
              <input type="checkbox" checked={checked} disabled={locked || !checked && (item.withheld || missing(item))}
                onChange={() => toggle(item)} />
              <span><small>{t(item.kind)} · {page * pageSize + index + 1}</small> <bdi>{label(item)}</bdi>
                {item.path && <small> <bdi>{place(item)}</bdi></small>}
                {missing(item) && <small> {t(item.kind === 'edge' ? 'requires' : 'requiresBoard')}</small>}</span>
            </label>;
          })}
        </div>
        {choices.length > pageSize && <div className="account-line">
          <button type="button" className="text-button" disabled={!page} onClick={() => setPage(page - 1)}>{t('previous')}</button>
          <small>{filtered.length ? page + 1 : 0} / {Math.ceil(filtered.length / pageSize)}</small>
          <button type="button" className="text-button" disabled={(page + 1) * pageSize >= filtered.length}
            onClick={() => setPage(page + 1)}>{t('next')}</button>
        </div>}
      </>}
    </details>
    <p>{locked ? t('locked') : t('hint')}{!locked && choices.some(item => item.kind === 'board') && ' ' + t('boardHint')}</p>
    {!locked && (dirty || selected.size > 0) && <div className="account-line">
      {dirty && <><p role="status">{t('changed')}</p><button type="button" className="secondary-button" onClick={onReview}>{t('check')}</button></>}
      {selected.size > 0 && <button type="button" className="text-button" onClick={() => onChange(new Set())}>{t('clear')}</button>}
    </div>}
  </section>;
}
