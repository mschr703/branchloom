import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Columns3, FileJson2, RefreshCw, X } from 'lucide-react';
import type { TeamTrelloInput, TeamTrelloScope } from '../../shared/team-trello';
import type { TrelloBoardSummary, TrelloConnectionStatus, TrelloImportCard, TrelloImportPreview } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { boardLabels, boardCount } from '../board-language';
import { reviewCopy } from './board-review-language';
import { planningText } from './project-planning-language';
import { PlanningSearch, usePlanPages } from './ProjectPlanningList';
import { teamTrelloText } from './team-trello-import-language';
import { ideasCopy } from './ideas-language';
import './project-planning.css';
import './team-trello-import.css';

export type TeamTrelloReceipt = { created: number; skipped: number };
type Props = {
  scope: TeamTrelloScope;
  destination: string;
  disabled: boolean;
  onShared: (receipt: TeamTrelloReceipt) => void;
};
type Source = { input: TeamTrelloInput; name: string; preview: TrelloImportPreview };
type Issue = 'tooLarge' | 'failed' | 'oldServer' | 'uncertain' | 'expired' | 'connectFailed' | 'disconnectFailed' | 'boardsFailed' | 'boardFailed' | 'changed';
const needsLogin = (error: unknown) =>
  /Trello-Zugriff abgelaufen|neu verbinden|Trello ist noch nicht verbunden|TRELLO_AUTH|TRELLO_EXPIRED/i.test(String(error));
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
  const language = useUiLanguage();
  const [open, setOpen] = useState(false);
  if (typeof window === 'undefined' || !window.studio?.previewTeamTrelloIdeas || !window.studio.acceptTeamTrelloIdeas) return null;
  return <>
    <button className="text-button team-trello-trigger" type="button" disabled={props.disabled} aria-haspopup="dialog"
      title={teamTrelloText(language)('title')} onClick={() => setOpen(true)}>
      <ArrowDownToLine size={16} aria-hidden />{ideasCopy[language].trello}</button>
    {open && createPortal(<TeamImportDialog {...props}
      key={JSON.stringify([props.scope.workspaceId, props.scope.projectId, props.scope.expectedMemberId])} close={() => setOpen(false)} />, document.body)}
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
  const [pending, setPending] = useState<'loading' | 'sharing' | 'boards' | 'signIn' | 'cancel' | 'disconnect'>();
  const [error, setError] = useState<Issue>();
  const [connection, setConnection] = useState<TrelloConnectionStatus>();
  const [available, setAvailable] = useState(false);
  const [boards, setBoards] = useState<TrelloBoardSummary[]>([]);
  const [boardId, setBoardId] = useState('');
  const board = boards.find(item => item.id === boardId);
  const request = useRef(0);
  const signingIn = useRef(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [query, search] = useState('');
  const [list, setList] = useState('');
  const [filter, setFilter] = useState('');
  const [checking, setChecking] = useState(false);
  const sharing = pending === 'sharing';
  const busy = !!pending || disabled;
  const fileDisabled = disabled || (!!pending && pending !== 'boards');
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
  const outside = chosen.length - matches.filter(card => selected.has(card.sourceId)).length;
  const chosenLists = new Set(chosen.map(card => card.listName).filter(Boolean));
  const all = !!open.length && open.every(card => selected.has(card.sourceId));
  const pages = usePlanPages(language, matches.length, JSON.stringify([checking, filter, list, query, source?.preview.fingerprint]));

  useLayoutEffect(() => {
    const node = dialog.current!;
    alive.current = true;
    if (node.showModal) node.showModal(); else node.open = true;
    void connect(false);
    return () => {
      alive.current = false;
      request.current++;
      if (signingIn.current) void window.studio.cancelTrelloSignIn().catch(() => {});
      if (node.open) node.close?.();
    };
  }, []);

  function reset() {
    setError(undefined); setChecking(false); setSource(undefined);
    setSelected(new Set()); search(''); setFilter(''); setList('');
  }

  function expire() {
    reset(); setConnection(undefined); setBoards([]); setBoardId(''); setError('expired');
  }

  async function connect(login: boolean) {
    if (!window.studio.trelloConnectionStatus) return;
    const id = ++request.current;
    signingIn.current = login;
    setError(undefined); setBoards([]); setBoardId('');
    setPending(login ? 'signIn' : 'boards');
    try {
      if (!login) {
        const canSignIn = await window.studio.trelloSignInAvailable().catch(() => false);
        if (request.current !== id) return;
        setAvailable(canSignIn);
      }
      const account = login ? await window.studio.signInWithTrello() : await window.studio.trelloConnectionStatus();
      if (request.current !== id) return;
      signingIn.current = false;
      setConnection(account);
      if (!account.connected) return;
      setPending('boards');
      const items = await window.studio.trelloBoards();
      if (request.current !== id) return;
      setBoards(items);
      setBoardId(items[0]?.id ?? '');
    } catch (reason) {
      if (request.current !== id) return;
      if (needsLogin(reason)) expire();
      else if (!String(reason).includes('abgebrochen')) setError(signingIn.current ? 'connectFailed' : 'boardsFailed');
    } finally {
      if (request.current === id) { signingIn.current = false; setPending(undefined); }
    }
  }

  async function cancelLogin() {
    if (!signingIn.current) return;
    signingIn.current = false;
    const id = ++request.current;
    setPending('cancel');
    try { await window.studio.cancelTrelloSignIn(); }
    catch { if (id === request.current) setError('connectFailed'); }
    finally { if (id === request.current) setPending(undefined); }
  }

  async function disconnect() {
    if (busy || !window.confirm(t('confirmDisconnect'))) return;
    const id = ++request.current;
    setPending('disconnect');
    try {
      await window.studio.disconnectTrello();
      if (request.current !== id) return;
      reset(); setConnection(undefined); setBoards([]); setBoardId('');
    } catch { if (request.current === id) setError('disconnectFailed'); }
    finally { if (request.current === id) setPending(undefined); }
  }

  async function load(choice: File | TrelloBoardSummary | Source) {
    if (lock.current || (choice instanceof File ? fileDisabled : busy)) return;
    if (pending === 'boards') {
      // A late board list must not replace a file preview or its error.
      request.current++; setPending(undefined);
    }
    const before = 'input' in choice ? selected : null;
    reset();
    if (choice instanceof File && choice.size > 8 * 1024 * 1024) { setError('tooLarge'); return; }
    lock.current = true;
    setPending('loading');
    try {
      const input: TeamTrelloInput = 'input' in choice ? choice.input : choice instanceof File
        ? { ...scope, json: await readExport(choice) } : { ...scope, boardId: choice.id };
      if (!alive.current) return;
      const preview = await window.studio.previewTeamTrelloIdeas(input);
      if (!alive.current) return;
      setSource({ name: choice.name, input, preview });
      // Like the import into an own project: every open card. Nothing is shared before the review.
      // Reading the same source again keeps the choice, as far as it is still possible.
      setSelected(new Set(preview.cards.filter(card => valid(card) && (before ? before.has(card.sourceId) : !card.archived)).map(card => card.sourceId)));
    } catch (reason) {
      if (!alive.current) return;
      const live = 'input' in choice ? !!choice.input.boardId : !(choice instanceof File);
      if (live && needsLogin(reason)) expire();
      else setError(live ? 'boardFailed' : 'failed');
    } finally { lock.current = false; if (alive.current) setPending(undefined); }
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
      const result = await window.studio.acceptTeamTrelloIdeas({ ...source.input,
        fingerprint: source.preview.fingerprint, sourceIds: chosen.map(card => card.sourceId), confirmed: true });
      if (alive.current) { onShared(result); close(); }
    } catch (reason) {
      if (!alive.current) return;
      if (source.input.boardId && needsLogin(reason)) expire();
      else setError(source.input.boardId && String(reason).includes('Review the Trello selection again') ? 'changed'
        : String(reason).includes('rejected the selection with long descriptions') ? 'oldServer' : 'uncertain');
    } finally { lock.current = false; if (alive.current) setPending(undefined); }
  }

  return <dialog ref={dialog} className="pp-dialog tt-dialog" aria-labelledby="team-trello-title" data-compact={!source || undefined}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!sharing) close(); }}>
    <header>
      <div>
        <h2 id="team-trello-title">{checking ? t('review') : t('title')}</h2>
        <div className="pp-caption"><bdi>{destination}</bdi>
          {source && <span>{source.input.boardId ? <Columns3 size={14} aria-hidden /> : <FileJson2 size={14} aria-hidden />}
            <bdi>{source.preview.boardName || source.name}</bdi></span>}
        </div>
      </div>
      <button className="icon-button" disabled={sharing} type="button" aria-label={closeLabel} onClick={close}>
        <X size={18} aria-hidden />
      </button>
    </header>
    {!source && <input ref={chooser} type="file" disabled={fileDisabled} accept=".json,application/json" hidden aria-label={t('file')}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void load(file);
      }} />}
    {error && <div className="pp-message" role="alert">{t(error)}
      {source && <button className="text-button" type="button" disabled={busy} onClick={() => void load(source)}>{b('reload')}</button>}
    </div>}
    {!source ? <>
      <div className="tt-intro">
        {pending ? <p role="status">{t(pending === 'loading' || pending === 'disconnect' ? 'loading' : pending === 'boards' ? 'boardsLoading' : 'waiting')}</p>
          : connection?.connected ? <>
            <div className="tt-account">
              <span>{t('connected')}{connection.memberName && <> · <bdi>{connection.memberName}</bdi></>}</span>
              {typeof window.studio.disconnectTrello === 'function' && <button className="text-button" type="button"
                disabled={disabled} onClick={() => void disconnect()}>{t('disconnect')}</button>}
              {board && <button className="icon-button" disabled={disabled} onClick={() => void connect(false)} type="button"
                title={b('reload')} aria-label={b('reload')}><RefreshCw size={16} aria-hidden /></button>}
            </div>
            {boards.length ? <label className="pp-field">{t('board')}
              <select value={boardId} disabled={disabled} onChange={event => { setError(undefined); setBoardId(event.target.value); }}>
                {boards.map(item => <option key={item.id} value={item.id}>{item.name || t('untitled')}</option>)}
              </select>
            </label> : !error && <p role="status">{t('noBoards')}</p>}
          </> : <p>{t(available ? 'browser' : 'unavailable')}</p>}
        <p>{t('preview')}</p>
      </div>
      <footer>
        <button className={(pending || available || connection?.connected ? 'text-button' : 'primary-button') + ' tt-file'} type="button" disabled={fileDisabled} title={t('hint')} onClick={() => chooser.current?.click()}>
          <FileJson2 size={16} aria-hidden />{t('file')}
        </button>
        {pending === 'signIn' ? <button className="secondary-button" type="button" onClick={() => void cancelLogin()}>
          {t('cancelLogin')}
        </button> : !pending && (board ? <button className="primary-button" type="button" disabled={disabled} onClick={() => void load(board)}>
          {t('show')}
        </button> : error === 'boardsFailed' || connection?.connected ? <button className="primary-button" type="button"
          disabled={disabled} onClick={() => void connect(false)}>{b('reload')}</button>
          : available && <button className="primary-button" type="button" disabled={disabled} onClick={() => void connect(true)}>
            {t('login')}
          </button>)}
      </footer>
    </> : <>
      <div className="pp-summary">
        {checking ? <>
          <p>{t('permission')}</p>
          <small>{p('selected')} · {chosen.length} / {b('archived')} · {chosen.filter(card => card.archived).length}
            {' / '}{t('empty')} · {chosen.filter(card => !card.description.trim()).length}</small>
          {!!chosenLists.size && <details>
            <summary>{t('fromLists')} · {chosenLists.size}</summary><bdi>{[...chosenLists].join(', ')}</bdi>
          </details>}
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
            {outside > 0 && <>
              <span role="status">{t('outside')} · {outside}</span>
              <button type="button" className="text-button" disabled={busy}
                onClick={() => setSelected(new Set(matches.filter(card => selected.has(card.sourceId)).map(card => card.sourceId)))}>
                {t('keepMatches')}
              </button>
            </>}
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
              <bdi>{card.title === '…' ? t('hiddenTitle') : card.title || t('untitled')}</bdi>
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
          <button type="button" className="text-button" disabled={busy} onClick={reset}>{t('change')}</button>
          <button type="button" className="primary-button" disabled={busy || !!error || !chosen.length} onClick={() => setChecking(true)}>
            {t('review')}{chosen.length > 0 && ` (${chosen.length})`}<ArrowRight size={16} aria-hidden />
          </button>
        </>}
      </footer>
    </>}
  </dialog>;
}
