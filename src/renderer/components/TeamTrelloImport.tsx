import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ArrowLeft, ArrowRight, FileJson2, X } from 'lucide-react';
import type { TeamTrelloInput } from '../../shared/team-trello';
import type { TrelloImportCard, TrelloImportPreview } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { boardLabels, boardCount } from '../board-language';
import { reviewCopy } from './board-review-language';
import { planningText } from './project-planning-language';
import { PlanningSearch, usePlanPages } from './ProjectPlanningList';
import { teamTrelloText } from './team-trello-import-language';
import './project-planning.css';
import './team-trello-import.css';

export type TeamTrelloReceipt = { created: number; skipped: number };
type Props = {
  scope: Omit<TeamTrelloInput, 'json'>;
  destination: string;
  disabled: boolean;
  onShared: (receipt: TeamTrelloReceipt) => void;
};
type Source = { json: string; filename: string; preview: TrelloImportPreview };
const duplicate = (card: TrelloImportCard) => !!(card.importedIdeaId || card.importedCardId);
const valid = (card: TrelloImportCard) => card.eligible && !card.reason && !duplicate(card);

function readExport(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject();
    reader.onabort = reader.onerror = () => reject();
    reader.readAsText(file);
  });
}

export function TeamTrelloImport(props: Props) {
  const t = teamTrelloText(useUiLanguage());
  const [open, setOpen] = useState(false);
  if (typeof window === 'undefined' || !window.studio?.previewTeamTrelloIdeas || !window.studio.acceptTeamTrelloIdeas) return null;
  return <>
    <button className="secondary-button team-trello-trigger" type="button" disabled={props.disabled} aria-haspopup="dialog"
      onClick={() => setOpen(true)}><ArrowDownToLine size={16} aria-hidden />{t('title')}</button>
    {open && createPortal(<TeamImportDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>;
}

function TeamImportDialog({ scope, destination, disabled, onShared, close }: Props & { close: () => void }) {
  const language = useUiLanguage();
  const t = teamTrelloText(language), b = boardLabels(language), p = planningText(language);
  const closeLabel = reviewCopy(language)('close');
  const dialog = useRef<HTMLDialogElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const alive = useRef(false);
  const lock = useRef(false);
  const [source, setSource] = useState<Source>();
  const [pending, setPending] = useState<'loading' | 'sharing'>();
  const [error, setError] = useState<'tooLarge' | 'failed' | 'uncertain'>();
  const [selected, setSelected] = useState(new Set<string>());
  const [query, search] = useState('');
  const [list, setList] = useState('');
  const [filter, setFilter] = useState('');
  const [checking, setChecking] = useState(false);
  const sharing = pending === 'sharing';
  const busy = !!pending || disabled;
  const cards = source?.preview.cards ?? [];
  const lists = new Set(cards.map(card => card.listName).filter((name): name is string => !!name));
  const eligible = cards.filter(valid);
  const taken = cards.filter(duplicate).length;
  const issues = cards.length - eligible.length - taken;
  const chosen = eligible.filter(card => selected.has(card.sourceId));
  const term = query.trim().toLocaleLowerCase();
  const matches = checking ? chosen : cards.filter(card => {
    if (list && card.listName !== list || filter === 'available' && !valid(card) ||
        filter === 'duplicates' && !duplicate(card) || filter === 'issues' && (valid(card) || duplicate(card)) ||
        filter === 'archived' && !card.archived) return false;
    return !term || [card.title, card.listName, card.description].some(text => text?.toLocaleLowerCase().includes(term));
  });
  const open = matches.filter(card => valid(card) && !card.archived);
  const all = !!open.length && open.every(card => selected.has(card.sourceId));
  const pages = usePlanPages(language, matches.length, JSON.stringify([checking, filter, list, query, source?.preview.fingerprint]));

  useLayoutEffect(() => {
    const node = dialog.current!;
    alive.current = true;
    if (node.showModal) node.showModal(); else node.open = true;
    return () => { alive.current = false; if (node.open) node.close?.(); };
  }, []);

  async function load(file?: File) {
    if (busy || lock.current || !file && !source) return;
    if (file && file.size > 8 * 1024 * 1024) { setError('tooLarge'); setSource(undefined); return; }
    lock.current = true;
    setError(undefined); setPending('loading'); setChecking(false); setSource(undefined);
    setSelected(new Set()); search(''); setFilter(''); setList('');
    try {
      const json = file ? await readExport(file) : source!.json;
      if (!alive.current) return;
      const preview = await window.studio.previewTeamTrelloIdeas({ ...scope, json });
      if (alive.current) setSource({ filename: file?.name ?? source!.filename, json, preview });
    } catch { if (alive.current) setError('failed'); }
    finally { lock.current = false; if (alive.current) setPending(undefined); }
  }

  function mark(items: TrelloImportCard[], checked: boolean) {
    const next = new Set(selected);
    for (const card of items) {
      if (checked && valid(card)) next.add(card.sourceId);
      else next.delete(card.sourceId);
    }
    setSelected(next);
  }

  async function share() {
    if (busy || error || lock.current || !source || !checking || !chosen.length) return;
    lock.current = true; setPending('sharing');
    try {
      const result = await window.studio.acceptTeamTrelloIdeas({ ...scope, json: source.json,
        fingerprint: source.preview.fingerprint, sourceIds: chosen.map(card => card.sourceId), confirmed: true });
      if (alive.current) { onShared(result); close(); }
    } catch { if (alive.current) setError('uncertain'); }
    finally { lock.current = false; if (alive.current) setPending(undefined); }
  }

  return <dialog ref={dialog} className="pp-dialog tt-dialog" aria-labelledby="team-trello-title" data-compact={!source || undefined}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!sharing) close(); }}>
    <header>
      <div>
        <h2 id="team-trello-title">{checking ? t('review') : t('title')}</h2>
        <div className="pp-caption"><bdi>{destination}</bdi>
          {source && <span><FileJson2 size={14} aria-hidden /> <bdi>{source.preview.boardName || source.filename}</bdi></span>}
        </div>
      </div>
      <button className="icon-button" disabled={sharing} type="button" aria-label={closeLabel} onClick={close}>
        <X size={18} aria-hidden />
      </button>
    </header>
    <input ref={chooser} type="file" accept=".json,application/json" hidden aria-label={t('file')}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void load(file);
      }} />
    {error && <div className="pp-message" role="alert">{t(error)}
      {source && <button className="text-button" type="button" disabled={busy} onClick={() => void load()}>{b('reload')}</button>}
    </div>}
    {!source ? <>
      <div className="tt-intro">
        <p>{t('hint')}</p><p>{t('preview')}</p>
      </div>
      <footer>
        <button className="secondary-button" type="button" onClick={close}>{b('cancel')}</button>
        <button className="primary-button" type="button" disabled={busy} onClick={() => chooser.current?.click()}>
          <FileJson2 size={16} aria-hidden />{pending ? t('loading') : t('file')}
        </button>
      </footer>
    </> : <>
      <div className="pp-summary">
        {checking ? <>
          <p>{t('permission')}</p>
          <small>{p('selected')} · {chosen.length} / {b('archived')} · {chosen.filter(card => card.archived).length}</small>
        </> : <>
          <p><b>{boardCount(language, 'cards', cards.length)}</b>
            <span>{t('available')} · {eligible.length}</span><span>{b('archived')} · {cards.filter(card => card.archived).length}</span>
            <span>{t('duplicates')} · {taken}</span><span>{t('issues')} · {issues}</span></p>
          {!!issues && <small>{t('limits')}</small>}
        </>}
      </div>
      <section className="pp-list" aria-label={t('title')}>
        {!checking && <>
          <PlanningSearch language={language} query={query} onChange={search}>
            {!!lists.size && <select value={list} aria-label={t('lists')} onChange={event => setList(event.target.value)}>
              <option value="">{t('lists')}</option>
              {Array.from(lists, name => <option value={name} key={name}>{name}</option>)}
            </select>}
            <select value={filter} aria-label={b('filter')} onChange={event => setFilter(event.target.value)}>
              <option value="">{b('allCards')}</option>
              <option value="available">{t('available')}</option><option value="archived">{b('archived')}</option>
              <option value="duplicates">{t('duplicates')}</option><option value="issues">{t('issues')}</option>
            </select>
          </PlanningSearch>
          <div className="pp-actions">
            <label className="pp-choice"><input type="checkbox" checked={all} disabled={!open.length || busy}
              ref={el => { if (el) el.indeterminate = !all && open.some(card => selected.has(card.sourceId)); }}
              onChange={event => mark(open, event.currentTarget.checked)} />{t('all')} ({open.length})</label>
            {!!chosen.length && <button type="button" className="text-button" onClick={() => setSelected(new Set())}>{b('clear')}</button>}
          </div>
        </>}
        <div className="pp-scroll" ref={pages.scroll}>
          {pages.slice(matches).map(card => <div key={card.sourceId} className="pp-row">
            {!checking && <label className="pp-select">
              <input type="checkbox" checked={selected.has(card.sourceId)} disabled={busy || !valid(card)}
                aria-label={b('select') + ' · ' + (card.title || t('untitled'))}
                onChange={event => mark([card], event.currentTarget.checked)} />
            </label>}
            <div className="pp-title">
              <bdi>{card.title || t('untitled')}</bdi>
              <small>{card.listName && <bdi>{card.listName}</bdi>}{card.archived && <span>{b('archived')}</span>}
                {duplicate(card) ? <span>{t('duplicates')}</span> : !valid(card) && <span className="pp-skipped">
                  {t(card.reason === 'Sensitive content' ? 'sensitive' : card.reason === 'Text exceeds team limits' ? 'long' : 'blocked')}</span>}</small>
              {!card.description ? !card.reason && <small>{t('empty')}</small> : checking || card.description.length <= 130 ?
                <p dir="auto">{card.description}</p> : <details>
                  <summary>{card.description.slice(0, 130)}…</summary>
                  <p dir="auto">{card.description}</p>
                </details>}
            </div>
          </div>)}
        </div>
        {pages.footer}
      </section>
      <footer>
        {checking ? <>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setChecking(false)}>
            <ArrowLeft size={16} aria-hidden />{t('edit')}
          </button>
          <button type="button" className="primary-button" disabled={busy || !!error || !chosen.length} onClick={() => void share()}>
            {sharing ? t('sharing') : t('share') + ' (' + chosen.length + ')'}
          </button>
        </> : <>
          <button type="button" className="text-button" disabled={busy} onClick={() => chooser.current?.click()}>{t('change')}</button>
          <button type="button" className="primary-button" disabled={busy || !!error || !chosen.length} onClick={() => setChecking(true)}>
            {t('review')} ({chosen.length})<ArrowRight size={16} aria-hidden />
          </button>
        </>}
      </footer>
    </>}
  </dialog>;
}
