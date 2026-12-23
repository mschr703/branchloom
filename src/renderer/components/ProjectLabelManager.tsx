import { Pencil, Trash2, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { LABEL_NAME_LIMIT, type LabelColor, type ProjectLabel, type ProjectLabelChange } from '../../shared/project-labels';
import { boardCount } from '../board-language';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { LabelColors } from './LabelMark';
import { labelProblem, projectLabelText } from './project-label-language';
import './label-manager.css';

type Draft = Pick<ProjectLabel, 'name' | 'color'>;
const blank: Draft = { name: '', color: 'default' };

export function ProjectLabelManager({ labels, project, language, readOnly = false, save, remove, onClose, returnTo }: {
  labels: readonly ProjectLabel[]; project: string; language: LanguagePreference; readOnly?: boolean;
  save: (change: Omit<ProjectLabelChange, 'projectId'>) => Promise<unknown>; remove: (label: ProjectLabel) => Promise<unknown>;
  onClose: () => void; returnTo?: () => HTMLElement | null | undefined;
}) {
  const t = projectLabelText(language);
  const id = useId();
  const dialog = useModalDialog(returnTo);
  const [fresh, setFresh] = useState(blank);
  const [open, setOpen] = useState<{ id: string; kind: 'edit' | 'remove'; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);

  async function run(at: string, action: () => Promise<unknown>, done: () => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await action(); done(); }
    catch (reason) { setError({ at, text: labelProblem(reason, language) }); }
    finally { setBusy(false); }
  }
  const show = (item: ProjectLabel, kind: 'edit' | 'remove') => { setError(null); setOpen({ id: item.id, kind, draft: { name: item.name, color: item.color } }); };
  const affected = (item: ProjectLabel) => item.stored ? t('affectedStored', boardCount(language, 'cards', item.cards), item.stored) : t('affected', boardCount(language, 'cards', item.cards));
  const problem = (at: string) => error?.at === at && <p role="alert">{error.text}</p>;
  const paint = (change: Draft) => (color: LabelColor) => ({ ...change, color });

  return createPortal(<dialog ref={dialog} className="label-manager" aria-labelledby={id} onCancel={event => { event.preventDefault(); if (busy) return; if (open) setOpen(null); else onClose(); }}>
    <header><div><h2 id={id}>{t('title')}</h2><small><bdi>{project}</bdi></small></div>
      <button type="button" className="icon-button" aria-label={t('close')} title={t('close')} disabled={busy} onClick={onClose}><X size={19} aria-hidden /></button></header>
    <div className="label-manager-body">
      {readOnly ? <p>{t('readOnly')}</p> : <form onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void run('new', () => save({ id: null, ...fresh, revision: null }), () => setFresh(blank));
      }}>
        <label>{t('newLabel')}<input value={fresh.name} maxLength={LABEL_NAME_LIMIT} onChange={event => { setFresh({ ...fresh, name: event.target.value }); setError(null); }} /></label>
        {fresh.name.trim() && <><LabelColors value={fresh.color} language={language} disabled={busy} onChange={color => setFresh(paint(fresh)(color))} />
          <button type="submit" className="secondary-button small" disabled={busy}>{t('create')}</button></>}
        {problem('new')}
      </form>}
      {labels.length ? <ul>{labels.map(item => {
        const here = open?.id === item.id ? open : null;
        if (here?.kind === 'edit') return <li key={item.id}><form onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void run(item.id, () => save({ id: item.id, ...here.draft, revision: item.revision }), () => setOpen(null));
        }}>
          <label>{t('name')}<input autoFocus value={here.draft.name} maxLength={LABEL_NAME_LIMIT} onChange={event => setOpen({ ...here, draft: { ...here.draft, name: event.target.value } })} /></label>
          <LabelColors value={here.draft.color} language={language} disabled={busy} onChange={color => setOpen({ ...here, draft: paint(here.draft)(color) })} />
          {here.draft.name.trim() !== item.name && item.cards > 0 && <p>{affected(item)} {t('evidence')}</p>}
          {problem(item.id)}
          <div className="label-manager-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => setOpen(null)}>{t('cancel')}</button>
            <button type="submit" className="primary-button small" disabled={busy || !here.draft.name.trim() || here.draft.name.trim() === item.name && here.draft.color === item.color}>{t('save')}</button></div>
        </form></li>;
        if (here) return <li key={item.id}><div className="label-manager-remove">
          <strong>{t('removeQuestion', item.name)}</strong>
          <p>{affected(item)} {t('removeEffect')}{item.cards > 0 && ' ' + t('evidence')}</p>
          {problem(item.id)}
          <div className="label-manager-actions"><button type="button" className="secondary-button small" autoFocus disabled={busy} onClick={() => setOpen(null)}>{t('cancel')}</button>
            <button type="button" className="danger-button small" disabled={busy} onClick={() => void run(item.id, () => remove(item), () => setOpen(null))}>{t('removeLabel')}</button></div>
        </div></li>;
        return <li key={item.id} className="label-manager-row"><i className="label-mark" data-label-color={item.color} aria-hidden="true" /><bdi>{item.name}</bdi>
          <small>{boardCount(language, 'cards', item.cards)}</small>
          {!readOnly && <><button type="button" className="icon-button" aria-label={t('edit', item.name)} title={t('edit', item.name)} disabled={busy} onClick={() => show(item, 'edit')}><Pencil size={15} aria-hidden /></button>
            <button type="button" className="icon-button" aria-label={t('remove', item.name)} title={t('remove', item.name)} disabled={busy} onClick={() => show(item, 'remove')}><Trash2 size={15} aria-hidden /></button></>}
        </li>;
      })}</ul> : <p>{t('empty')}</p>}
    </div>
  </dialog>, document.body);
}
