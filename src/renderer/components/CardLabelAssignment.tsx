import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { labelKey, type ProjectLabel } from '../../shared/project-labels';
import { boardCount } from '../board-language';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { labelProblem, projectLabelText } from './project-label-language';
import './LabelMark';
import './label-manager.css';

/** Puts labels on several cards at once. A label that only some of them have stays as it is until it is touched. */
export function CardLabelAssignment({ cards, catalog, language, apply, onClose, returnTo }: {
  /** The labels of each selected card. */
  cards: readonly (readonly string[])[]; catalog: readonly ProjectLabel[]; language: LanguagePreference;
  apply: (add: string[], remove: string[]) => Promise<void>; onClose: () => void; returnTo?: () => HTMLElement | null | undefined;
}) {
  const t = projectLabelText(language);
  const id = useId();
  const dialog = useModalDialog(returnTo);
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const count = (item: ProjectLabel) => cards.filter(labels => labels.some(name => labelKey(name) === labelKey(item.name))).length;
  const pick = (add: boolean) => catalog.filter(item => wanted.get(item.id) === add).map(item => item.id);

  function toggle(item: ProjectLabel) {
    const on = count(item), next = !(wanted.get(item.id) ?? on === cards.length);
    const map = new Map(wanted);
    if (on === (next ? cards.length : 0)) map.delete(item.id); else map.set(item.id, next);
    setWanted(map);
    setError('');
  }
  async function submit() {
    if (busy || !wanted.size) return;
    setBusy(true);
    setError('');
    try { await apply(pick(true), pick(false)); onClose(); }
    catch (reason) { setError(labelProblem(reason, language)); setBusy(false); }
  }
  return createPortal(<dialog ref={dialog} className="label-manager" aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><div><h2 id={id}>{t('assignTitle')}</h2><small>{boardCount(language, 'cards', cards.length)}</small></div>
      <button type="button" className="icon-button" aria-label={t('close')} title={t('close')} disabled={busy} onClick={onClose}><X size={19} aria-hidden /></button></header>
    <div className="label-manager-body">
      {catalog.length ? <ul>{catalog.map(item => {
        const on = count(item), change = wanted.get(item.id);
        return <li key={item.id}><label className="label-manager-check">
          <input type="checkbox" checked={change ?? on === cards.length} disabled={busy}
            ref={element => { if (element) element.indeterminate = change === undefined && on > 0 && on < cards.length; }} onChange={() => toggle(item)} aria-label={item.name} aria-describedby={id + item.id} />
          <i className="label-mark" data-label-color={item.color} aria-hidden="true" /><bdi>{item.name}</bdi>
          <small id={id + item.id}>{change === undefined ? on > 0 && on < cards.length ? t('onSome', on, cards.length) : '' : t(change ? 'adds' : 'removes')}</small></label></li>;
      })}</ul> : <p>{t('empty')}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer>
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
      <button type="button" className="primary-button" disabled={busy || !wanted.size} onClick={() => void submit()}>{busy ? t('saving') : t('apply', boardCount(language, 'cards', cards.length))}</button>
    </footer>
  </dialog>, document.body);
}
