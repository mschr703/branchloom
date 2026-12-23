import { File as FileIcon, Paperclip, X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { CARD_FILE_LIMIT, type CardFileDraft } from '../../shared/new-card';
import { DESCRIPTION_MAX } from '../../shared/team-card-description';
import type { LabelColor, ProjectLabel } from '../../shared/project-labels';
import type { CardPriority } from '../../shared/types';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { comboLabel } from '../shortcut-language';
import { ariaShortcut, isShortcut, shortcutKeys } from '../shortcuts';
import { useModalDialog } from '../use-modal-dialog';
import { CardLabelField } from './CardLabelField';
import { CardText } from './CardText';
import { cardCreateLabels } from './team-card-create-language';
import { taskComposerText, taskFailure } from './task-composer-language';
import './task-composer.css';

export interface TaskDraft { columnId: string; title: string; description: string; priority: CardPriority; labels: string[]; files: CardFileDraft[] }
export const emptyTask = (columnId: string, title = ''): TaskDraft => ({ columnId, title, description: '', priority: 'none', labels: [], files: [] });
export const taskStarted = (draft: TaskDraft) => !!(draft.title.trim() || draft.description.trim() || draft.priority !== 'none' || draft.labels.length || draft.files.length);

type Props = {
  project: string;
  /** Columns a new task may be put into. */
  columns: { id: string; name: string }[];
  /** Kept by the board, so closing the window loses nothing. */
  draft: TaskDraft;
  change: (update: (draft: TaskDraft) => TaskDraft) => void;
  language: LanguagePreference;
  /** Without it the server takes only a title and a column. */
  details?: boolean;
  /** Who will read the text, or why this person cannot write one. */
  readers?: string;
  describe?: boolean;
  /** The labels of the project. Without them a new task cannot have any. */
  labels?: { catalog: readonly Pick<ProjectLabel, 'id' | 'name' | 'color'>[]; create?: (name: string, color: LabelColor) => Promise<boolean> };
  /** Who will see the files. `refused` says why none can be attached. */
  files: { note: string } | { refused: string };
  /** Shown next to the button. With `blocked` nothing can be created until it is gone. */
  warning?: string;
  blocked?: boolean;
  error?: string;
  execution: ReactNode;
  busy?: boolean;
  locked?: boolean;
  submit: () => void;
  discard: () => void;
  onClose: () => void;
  returnTo?: () => HTMLElement | null | undefined;
};

export function TaskComposer({ project, columns, draft, change, language, details = true, readers, describe = true, labels, files, warning, blocked = false, error,
  execution, busy = false, locked = false, submit, discard, onClose, returnTo }: Props) {
  const t = taskComposerText(language), board = boardLabels(language);
  const dialog = useModalDialog(returnTo);
  const ids = useId();
  const titleField = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [checked, setChecked] = useState(false);
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(0);
  const [refused, setRefused] = useState<string[]>([]);
  const off = busy || locked;
  const set = (values: Partial<TaskDraft>) => { if (!off) change(current => ({ ...current, ...values })); };
  const column = columns.some(item => item.id === draft.columnId) ? draft.columnId : '';
  const untitled = checked && !draft.title.trim();

  async function add(chosen: File[]) {
    if (off || !chosen.length) return;
    if ('refused' in files) { setRefused([files.refused]); return; }
    setRefused([]);
    setAdding(count => count + 1);
    let room = CARD_FILE_LIMIT - draft.files.length;
    try {
      for (const file of chosen) {
        try {
          if (room-- <= 0) { setRefused(old => [...old, t('fileMany')]); break; }
          const staged = await window.studio.stageCardFile(file);
          change(current => current.files.some(item => item.id === staged.id) ? current : { ...current, files: [...current.files, staged] });
        } catch (reason) { setRefused(old => [...old, taskFailure(reason, language, file.name)]); }
      }
    } finally { setAdding(count => count - 1); }
  }
  function remove(file: CardFileDraft) {
    set({ files: draft.files.filter(item => item !== file) });
    setRefused([]);
    void window.studio.releaseCardFiles([file.id]).catch(() => undefined);
  }
  function send(event?: FormEvent) {
    event?.preventDefault();
    if (off || blocked || adding || !column) return;
    setChecked(true);
    setRefused([]);
    if (draft.title.trim()) submit();
    else titleField.current?.focus();
  }
  const size = (bytes: number) => new Intl.NumberFormat(languageLocale(language), { style: 'unit', maximumFractionDigits: 1,
    unit: bytes < 1_000_000 ? 'kilobyte' : 'megabyte' }).format(bytes < 1_000_000 ? Math.max(0.1, bytes / 1_000) : bytes / 1_000_000);
  const [sendKey] = shortcutKeys('send');
  const carriesFiles = (types: readonly string[]) => types.includes('Files');

  return createPortal(<dialog ref={dialog} className="task-composer" aria-labelledby={ids + 'heading'} data-over={over || undefined}
    onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (leaving) setLeaving(false); else if (!busy) onClose(); }}
    onDragOver={event => { if (carriesFiles(event.dataTransfer.types)) { event.preventDefault(); setOver(true); } }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false); }}
    onDrop={event => {
      if (!carriesFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      setOver(false);
      void add([...event.dataTransfer.files]);
    }}
    onPaste={event => {
      // Copied cells or paragraphs also carry a picture of themselves. Their text belongs into the text field.
      if (!event.clipboardData.files.length || event.clipboardData.getData('text/plain')) return;
      event.preventDefault();
      void add([...event.clipboardData.files]);
    }}>
    <form onSubmit={send} noValidate onKeyDown={event => {
      if (isShortcut('send', event)) { event.preventDefault(); send(); }
    }}>
      <header className="task-composer-head">
        <div><h2 id={ids + 'heading'}>{t('heading')}</h2><small><bdi>{project}</bdi></small></div>
        <button className="icon-button" type="button" aria-label={t('close')} title={t('close')} disabled={busy} onClick={onClose}><X size={19} aria-hidden /></button>
      </header>
      <div className="task-composer-body">
        <label className="task-composer-title">{t('title')}<input ref={titleField} autoFocus required maxLength={160} autoComplete="off" value={draft.title} disabled={off}
          aria-invalid={untitled || undefined} aria-describedby={untitled ? ids + 'title' : undefined} onChange={event => set({ title: event.target.value })} /></label>
        {untitled && <p className="task-composer-problem" id={ids + 'title'}>{t('titleMissing')}</p>}
        {details && describe && <div className="task-composer-text">
          {reading ? <section aria-label={t('preview')}><span>{t('description')}</span>
            <div className="task-composer-preview" tabIndex={0}>{draft.description.trim() ? <CardText text={draft.description} /> : <p>{t('empty')}</p>}</div></section>
            : <label>{t('description')}<textarea rows={6} maxLength={DESCRIPTION_MAX} value={draft.description} disabled={off} placeholder={t('descriptionHint')}
              aria-describedby={readers ? ids + 'readers' : undefined} onChange={event => set({ description: event.target.value })} /></label>}
          <div className="task-composer-mode" role="group" aria-label={t('mode')}>
            <button type="button" aria-pressed={!reading} onClick={() => setReading(false)}>{t('write')}</button>
            <button type="button" aria-pressed={reading} onClick={() => setReading(true)}>{t('preview')}</button>
          </div>
        </div>}
        {details && readers && <p id={ids + 'readers'}>{readers}</p>}
        {'note' in files && <section className="task-composer-files" aria-label={t('files')}>
          <div><button type="button" className="secondary-button small" disabled={off} onClick={() => picker.current?.click()}><Paperclip size={15} aria-hidden />{t('chooseFiles')}</button>
            <span>{t(over ? 'dropHere' : 'dropHint')}</span></div>
          <input ref={picker} type="file" multiple hidden aria-hidden tabIndex={-1}
            onChange={event => { const chosen = [...event.target.files ?? []]; event.target.value = ''; void add(chosen); }} />
          {draft.files.length > 0 && <ul>{draft.files.map(file => <li key={file.id}><FileIcon size={15} aria-hidden /><span><bdi>{file.name}</bdi>
            <small>{size(file.size)}{!file.canOpen && ' · ' + t('closedType')}</small></span>
            <button type="button" className="icon-button" disabled={off} aria-label={t('removeFile', file.name)} title={t('removeFile', file.name)} onClick={() => remove(file)}><X size={15} aria-hidden /></button></li>)}</ul>}
          <p>{files.note}</p>
        </section>}
        {refused.length > 0 && <div className="task-composer-problem" role="alert">{refused.map((text, index) => <p key={index}>{text}</p>)}</div>}
        <div className="task-composer-place">
          <label>{board('column')}<select required value={column} disabled={off} aria-invalid={!column} onChange={event => set({ columnId: event.target.value })}>
            {!column && <option value="" disabled>{board('choose')}</option>}
            {columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {details && <label>{board('priority')}<select value={draft.priority} disabled={off} onChange={event => set({ priority: event.target.value as CardPriority })}>
            {CARD_PRIORITIES.map(item => <option key={item.value} value={item.value}>{board(item.value)}</option>)}</select></label>}
        </div>
        {!column && <p className="task-composer-problem" role="alert">{cardCreateLabels(language)('columnGone')}</p>}
        {labels && <CardLabelField labels={draft.labels} catalog={labels.catalog} onCreate={labels.create} language={language} disabled={off} onChange={next => set({ labels: next })} />}
        <details className="task-composer-run"><summary>{t('execution')}</summary>{execution}</details>
        {warning && <p className="task-composer-warning" role="status">{warning}</p>}
        {error && <p className="task-composer-problem" role="alert">{error}</p>}
      </div>
      <footer className="task-composer-foot">
        {leaving ? <>
          <strong role="alert">{t('discardQuestion')}</strong>
          <button type="button" className="secondary-button" autoFocus onClick={() => setLeaving(false)}>{t('keep')}</button>
          <button type="button" className="danger-button" onClick={discard}>{t('confirmDiscard')}</button>
        </> : <>
          {taskStarted(draft) && <button type="button" className="text-button" disabled={busy} onClick={() => setLeaving(true)}>{t('discard')}</button>}
          <button type="submit" className="primary-button" disabled={off || blocked || adding > 0 || !column} aria-keyshortcuts={ariaShortcut('send')} title={sendKey && comboLabel(sendKey, language)}>{busy ? board('saving') : board('createTask')}</button>
        </>}
      </footer>
    </form>
  </dialog>, document.body);
}
