import { RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TrashedCard } from '../../shared/card-trash';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { cardPanelCopy } from './card-panel-language';
import { cardTrashText } from './card-trash-language';
import { localArchiveText } from './local-archive-language';
import type { Mutate } from './shared';
import './card-trash.css';

interface TrashProps {
  projectId: string;
  language: LanguagePreference;
  mutate: Mutate;
  queueRunning: boolean;
}

export function CardTrashButton({ count, disabled, ...props }: TrashProps & { count?: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} className="secondary-button" type="button" disabled={disabled} aria-haspopup="dialog"
      onClick={event => {
        const menu = event.currentTarget.closest('details');
        if (menu) menu.open = false;
        setOpen(true);
      }}><Trash2 size={16} aria-hidden />{cardTrashText[props.language].label} ({count ?? 0})</button>
    {open && createPortal(<TrashDialog {...props} dismiss={() => {
      setOpen(false);
      trigger.current?.closest('details')?.querySelector('summary')?.focus();
    }} />, document.body)}
  </>;
}

function TrashDialog({ projectId, language, mutate, queueRunning, dismiss }: TrashProps & { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<TrashedCard[]>();
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<'list' | 'restore'>();
  const [restored, setRestored] = useState('');
  const t = cardTrashText[language];
  const a = localArchiveText[language];
  const labels = boardLabels(language);
  const destination = (item: TrashedCard) => item.archived ? labels('archive') + ' · ' + item.columnName : item.columnName;
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setError(undefined); setItems(undefined);
    void window.studio.localCardTrash({ action: 'list', projectId }).then(result => {
      if (!active) return;
      if (result.projectId !== projectId) setError('list');
      else setItems(result.items);
    }).catch(() => { if (active) setError('list'); });
    return () => { active = false; };
  }, [projectId, retry]);

  async function restore(item: TrashedCard) {
    if (queueRunning || saving || error || !window.confirm(a.restore.replace('{title}', () => item.title) + '\n\n' + destination(item))) return;
    setSaving(true); setRestored('');
    try {
      const result = await mutate(() => window.studio.localCardTrash({
        action: 'restore', projectId, cardId: item.id, stamp: item.stamp, confirmed: true,
      }));
      if (result?.projectId !== projectId || result.items.some(entry => entry.id === item.id)) { setError('restore'); return; }
      setItems(result.items);
      setRestored(item.title);
    } catch { setError('restore'); }
    finally { setSaving(false); }
  }

  return <dialog ref={dialog} className="card-trash" aria-labelledby="card-trash-title"
    onCancel={event => { if (saving) event.preventDefault(); }} onClose={dismiss}>
    <header>
      <h2 id="card-trash-title">{t.label}{items && ' (' + items.length + ')'}</h2>
      <button className="icon-button" disabled={saving} type="button" aria-label={t.close} onClick={() => dialog.current?.close()}><X size={18} aria-hidden /></button>
    </header>
    <p>{t.hint}</p>
    {error ? <div role="alert">{error === 'list' ? t.failed : a.failed}
      <button type="button" className="secondary-button small" onClick={() => setRetry(value => value + 1)}>{labels('reload')}</button>
    </div> : !items && <p role="status">{t.checking}</p>}
    {restored && <p role="status"><bdi>{restored}</bdi> · {a.restored}</p>}
    {items?.length === 0 && <p>{t.empty}</p>}
    {queueRunning && !!items?.length && <p role="status">{a.queue}</p>}
    {!!items?.length && <ul>{items.map(item => <li key={item.stamp}>
      <div><bdi>{item.title}</bdi>
        <small>{destination(item)} · <time dateTime={item.deletedAt}>{new Date(item.deletedAt).toLocaleDateString(languageLocale(language))}</time></small>
      </div>
      <button className="secondary-button small" type="button" disabled={queueRunning || saving || !!error}
        onClick={() => void restore(item)}><RotateCcw size={15} aria-hidden />{cardPanelCopy[language].restore}</button>
    </li>)}</ul>}
  </dialog>;
}
