import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { ProjectGitSetup } from './ProjectGitSetup';
import { workflowLabels } from './workflow-language';
import './workflow-draft-dialog.css';

interface Props {
  snapshot: ProjectSnapshot;
  language: LanguagePreference;
  editing: boolean;
  fromPlan: boolean;
  name: string;
  onName: (name: string) => void;
  cardIds: string[];
  onCards: (ids: string[]) => void;
  steps: number;
  needsProof: boolean;
  withCopies: boolean;
  onSave: () => Promise<boolean>;
  onClose: () => void;
  children: ReactNode;
}

/** All entries edit an unsent draft. Starting it remains a separate action on the saved workflow. */
export function WorkflowDraftDialog({ snapshot, language, editing, fromPlan, name, onName, cardIds,
  onCards, steps, needsProof, withCopies, onSave, onClose, children }: Props) {
  const t = workflowLabels(language);
  const title = useId(), help = useId();
  const dialog = useModalDialog();
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = saving || preparing;
  const cards = snapshot.cards.filter(card => !card.archivedAt || editing && cardIds.includes(card.id));
  const cardSet = new Set(cards.map(card => card.id));
  const suggested = fromPlan && !editing && snapshot.columns.find(column => column.name.trim().toLowerCase() === 'executing');
  const missing = cardIds.filter(id => !cardSet.has(id));
  const ready = !!name.trim() && cardIds.length > 0 && !missing.length && steps > 0 && !needsProof;
  useLayoutEffect(() => {
    dialog.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [dialog]);

  const close = () => { if (!busy && !inFlight.current) onClose(); };
  async function save() {
    if (busy || !ready || inFlight.current) return;
    inFlight.current = true;
    setSaving(true); setFailed(false);
    try {
      if (!await onSave()) setFailed(true);
    } catch { setFailed(true); }
    finally { inFlight.current = false; setSaving(false); }
  }

  return <dialog ref={dialog} className="workflow-draft-modal" aria-labelledby={title}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}
    onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <form className="dialog wide" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="dialog-heading">
        <h2 id={title}>{editing ? t('editWorkflow') : t('createTitle')}</h2>
        <button className="icon-button" type="button" disabled={busy} onClick={close} aria-label={t('close')}><X size={18} aria-hidden /></button>
      </div>
      <div className="wf-draft-scroll">
      <fieldset className="wf-draft-body" disabled={busy}>
        <label>{t('name')}<input required maxLength={100} value={name} onChange={event => onName(event.target.value)} placeholder={t('nameHint')} /></label>
        <section className="form-section">
          <h3>{t('cards')} · {cardIds.length}</h3>
          {fromPlan && !missing.length && <p>{t('cardPlan')}</p>}
          {missing.length > 0 && <p role="alert" className="inline-error">{t('checkCards')}
            <button type="button" className="text-button" onClick={() => onCards(cardIds.filter(id => !missing.includes(id)))}>{t('removeMissing')}</button>
          </p>}
          <div className="option-grid" data-long={cards.length > 6 || undefined}>{cards.length ? cards.map(card => <label className="check-option" key={card.id}>
            <input type="checkbox" checked={cardIds.includes(card.id)} onChange={() => onCards(cardIds.includes(card.id) ? cardIds.filter(id => id !== card.id) : [...cardIds, card.id])} />
            <span>{card.title}</span></label>) : <span className="field-help">{t('firstCard')}</span>}</div>
        </section>
        <section className="form-section">
          <h3>{t('steps')} · {steps}</h3>
          <p>{suggested ? t('implementationStep', suggested.name) : t('stepHelp')} {editing ? t('append') : t('initialOrder')}</p>
          {children}
          {withCopies && <>
            <p>{t('parallelHelp')}</p>
            {!snapshot.team && typeof window.studio.projectGitSetup === 'function' &&
              <ProjectGitSetup currentOnly key={snapshot.project.id} projectId={snapshot.project.id} language={language} onSaving={setPreparing} disabled={saving} />}
          </>}
        </section>
      </fieldset>
      </div>
      <div className="dialog-actions">
        <small id={help} role={failed ? 'alert' : 'status'}>{failed ? t('saveDraftFailed') :
          !cardIds.length ? t('selectCards') : !steps ? t('chooseStep') : needsProof ? t('checkModel') : t('draftOnly')}</small>
        <button className="secondary-button" type="button" onClick={close} disabled={busy}>{t('cancel')}</button>
        <button className="primary-button" type="submit" disabled={busy || !ready} aria-describedby={help}>{editing ? t('save') : t('add')}</button>
      </div>
    </form>
  </dialog>;
}
