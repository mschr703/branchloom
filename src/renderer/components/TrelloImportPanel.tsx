import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, FileJson2, LoaderCircle, Upload, X } from 'lucide-react';
import type { Column, TrelloBoardSummary, TrelloConnectionStatus, TrelloImportCard, TrelloImportPreview, TrelloImportResult } from '../../shared/types';
import type { TrelloIdeaComparison, TrelloIdeaImportResult } from '../../shared/types';
import type { IdeaCategory } from '../../shared/ideas';
import type { Mutate } from './shared';
import { boardCount } from '../board-language';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { coreMessage, ideaToolProblem } from './idea-tools-problem';
import { ideasCopy } from './ideas-language';
import { PROJECT_LABEL_REFUSED } from '../../shared/project-labels';
import type { TrelloLabelNames } from '../../shared/trello-labels';
import { isLabelProblem, labelProblem } from './project-label-language';
import { sameLabels, trelloLabelNames, TrelloSameLabels } from './TrelloSameLabels';
import { trelloImportCount, trelloImportText, trelloLabelNote } from './trello-import-language';
import './trello-connect.css';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const PAGE_SIZE = 40;

export function defaultTrelloSelection(preview: TrelloImportPreview): string[] {
  return preview.cards.filter((card) => card.eligible && !card.archived && !card.importedCardId && !card.importedIdeaId).map((card) => card.sourceId);
}

export function suggestedTrelloListColumns(preview: TrelloImportPreview, columns: Column[], fallbackColumnId: string): Record<string, string> {
  const byName = new Map(columns.map((column) => [column.name.trim().toLocaleLowerCase(), column.id]));
  return Object.fromEntries(preview.cards.filter((card) => card.listId).map((card) => [card.listId!, byName.get((card.listName ?? '').trim().toLocaleLowerCase()) ?? fallbackColumnId]));
}

export function importable(card: TrelloImportCard): boolean {
  return card.eligible && !card.importedCardId && !card.importedIdeaId;
}

export function trelloCardStatus(card: TrelloImportCard, language: LanguagePreference = 'de'): string {
  const t = trelloImportText(language);
  if (card.importedIdeaId && card.sourceChange === 'changed') return t('changed');
  if (card.importedCardId) return t('imported');
  if (card.importedIdeaId) return t('inIdeas');
  if (card.reason) return `${t('problem')}: ${ideaToolProblem(card.reason, language)}`;
  return t(card.archived ? 'archived' : 'ready');
}

export function TrelloCardRow({ card, checked, disabled, onToggle }: { card: TrelloImportCard; checked: boolean; disabled: boolean; onToggle: () => void }) {
  const language = useUiLanguage();
  const t = trelloImportText(language);
  return <label className={importable(card) ? 'trello-card-row' : 'trello-card-row unavailable'}><input type="checkbox" checked={checked} disabled={!importable(card) || disabled} onChange={onToggle} /><span><strong>{card.title || t('untitled')}</strong><small>{card.listName ?? t('noList')} · {trelloCardStatus(card, language)}</small>{card.labels.length ? <small>{t('labels')}: {card.labels.join(', ')}</small> : null}{card.labelNote ? <small>{trelloLabelNote(language, card.labelNote)}</small> : null}{card.description ? <em>{card.description.slice(0, 140)}</em> : null}</span></label>;
}

export function TrelloImportPanel({ projectId, columns, mutate, onClose, destination = 'ideas', onIdeasImported, onBoardImported }: {
  projectId: string; columns: Column[]; mutate: Mutate; onClose: () => void; destination?: 'cards' | 'ideas'; onIdeasImported?: () => Promise<void>; onBoardImported?: () => void;
}) {
  const language = useUiLanguage();
  const t = trelloImportText(language);
  const problem = (reason: unknown) => ideaToolProblem(reason, language);
  const [target, setTarget] = useState<'cards' | 'ideas'>(destination);
  const ideasTarget = target === 'ideas';
  const fileRequestId = useRef(0);
  const cardListRef = useRef<HTMLDivElement>(null);
  /** Unknown until it is clear which way works here. */
  const [mode, setMode] = useState<'live' | 'file' | null>(null);
  const [connection, setConnection] = useState<TrelloConnectionStatus | null>(null);
  const [signInAvailable, setSignInAvailable] = useState(false);
  const [key, setKey] = useState('');
  const [token, setToken] = useState('');
  const [boards, setBoards] = useState<TrelloBoardSummary[]>([]);
  const [boardId, setBoardId] = useState('');
  const [previewBoardId, setPreviewBoardId] = useState('');
  const [previewMode, setPreviewMode] = useState<'live' | 'file' | null>(null);
  const [fileName, setFileName] = useState('');
  const [json, setJson] = useState('');
  const [preview, setPreview] = useState<TrelloImportPreview | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [columnId, setColumnId] = useState(columns.find((column) => column.name.toLowerCase() === 'to do')?.id ?? columns[0]?.id ?? '');
  const [columnByListId, setColumnByListId] = useState<Record<string, string> | null>(null);
  const [ownLabels, setOwnLabels] = useState<TrelloLabelNames>({});
  const [labelError, setLabelError] = useState('');
  const [category, setCategory] = useState<IdeaCategory>('idea');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<'status' | 'signin' | 'read' | 'connect' | 'boards' | 'preview' | 'accept' | 'compare' | 'reconcile' | null>('status');
  const [error, setError] = useState('');
  const [result, setResult] = useState<TrelloImportResult | TrelloIdeaImportResult | null>(null);
  const [comparison, setComparison] = useState<TrelloIdeaComparison | null>(null);
  const [copyTitle, setCopyTitle] = useState(false);
  const [copyBody, setCopyBody] = useState(false);
  const [reconciled, setReconciled] = useState(false);
  const matching = useMemo(() => preview?.cards.filter((card) => `${card.title} ${card.description} ${card.listName ?? ''} ${card.labels.join(' ')}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())) ?? [], [preview, filter]);
  const matchingCount = matching.length;
  const pageCount = Math.max(1, Math.ceil(matchingCount / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const shown = matching.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const selectedOnPage = shown.filter((card) => selectedIds.includes(card.sourceId)).length;
  const selectedMatches = useMemo(() => {
    const ids = new Set(matching.map(card => card.sourceId));
    return selectedIds.filter(id => ids.has(id));
  }, [matching, selectedIds]);
  const sourceLists = useMemo(() => [...new Map(preview?.cards.filter((card) => card.listId).map((card) => [card.listId!, card.listName ?? '']) ?? [])], [preview]);

  const same = useMemo(() => preview && !ideasTarget ? sameLabels(preview, selectedIds) : [], [preview, ideasTarget, selectedIds]);

  /** The buttons stand below the list. The next page is read from its first card. */
  function turnPage(next: number) {
    flushSync(() => setPage(next));
    cardListRef.current?.scrollIntoView?.({ block: 'start' });
  }

  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === 'Escape' && busy === null) onClose(); }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [busy, onClose]);

  useEffect(() => {
    let current = true;
    void Promise.all([window.studio.trelloConnectionStatus(), window.studio.trelloSignInAvailable()]).then(async ([saved, available]) => {
      if (!current) return;
      setSignInAvailable(available);
      setConnection(saved);
      setMode(saved.connected || available ? 'live' : 'file');
      if (saved.connected) {
        const next = await window.studio.trelloBoards();
        if (current) { setBoards(next); setBoardId(next[0]?.id ?? ''); }
      }
    }).catch((reason) => { if (current) { setMode(known => known ?? 'file'); setError(problem(reason)); } })
      .finally(() => { if (current) setBusy(null); });
    return () => { current = false; };
  }, []);

  function clearPreview() { setPreview(null); setSelectedIds([]); setPage(0); setColumnByListId(null); setOwnLabels({}); setLabelError(''); setResult(null); setComparison(null); setReconciled(false); setPreviewBoardId(''); setPreviewMode(null); setError(''); }

  async function signIn() {
    clearPreview(); setBusy('signin');
    try {
      const saved = await window.studio.signInWithTrello();
      setConnection(saved);
      const next = await window.studio.trelloBoards();
      setBoards(next); setBoardId(next[0]?.id ?? '');
    } catch (reason) {
      if (!coreMessage(reason).includes('abgebrochen')) setError(problem(reason));
    } finally { setBusy(null); }
  }

  async function cancelSignIn() {
    try { await window.studio.cancelTrelloSignIn(); }
    catch (reason) { setError(problem(reason)); }
  }

  async function openAuthorization() {
    setError('');
    try { await window.studio.openTrelloAuthorization(key.trim()); }
    catch (reason) { setError(problem(reason)); }
  }

  async function openAppAdmin() {
    setError('');
    try { await window.studio.openTrelloAppAdmin(); }
    catch (reason) { setError(problem(reason)); }
  }

  async function connect() {
    setBusy('connect'); setError(''); clearPreview();
    try {
      const saved = await window.studio.connectTrello({ key: key.trim(), token: token.trim() });
      setConnection(saved); setKey(''); setToken('');
      const next = await window.studio.trelloBoards();
      setBoards(next); setBoardId(next[0]?.id ?? '');
    } catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  async function disconnect() {
    setBusy('connect'); setError('');
    try { await window.studio.disconnectTrello(); setConnection({ connected: false, memberName: null }); setBoards([]); setBoardId(''); clearPreview(); }
    catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  async function refreshBoards() {
    setBusy('boards'); setError(''); clearPreview();
    try { const next = await window.studio.trelloBoards(); setBoards(next); setBoardId(next.some((board) => board.id === boardId) ? boardId : next[0]?.id ?? ''); }
    catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Otherwise a second export under the same name would not count as a change.
    event.target.value = '';
    const requestId = ++fileRequestId.current;
    setFileName(file?.name ?? ''); setJson(''); clearPreview(); setBusy(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setError(t('fileTooLarge')); return; }
    setBusy('read');
    try { const content = await file.text(); if (fileRequestId.current !== requestId) return; if (!content.trim()) { setError(t('fileEmpty')); return; } setJson(content); await inspect(content); }
    catch (reason) { if (fileRequestId.current === requestId) setError(`${t('fileUnreadable')}: ${coreMessage(reason)}`); }
    finally { if (fileRequestId.current === requestId) setBusy(null); }
  }

  async function inspect(json: string, ideasTarget = target === 'ideas') {
    if (!mode || mode === 'file' && !json || mode === 'live' && !boardId) return;
    setBusy('preview'); setError(''); setPreview(null); setResult(null); setComparison(null); setReconciled(false);
    try {
      const selectedBoard = boardId;
      const next = ideasTarget
        ? mode === 'live' ? await window.studio.previewTrelloBoardIdeas({ projectId, boardId: selectedBoard }) : await window.studio.previewTrelloIdeas({ projectId, json })
        : mode === 'live' ? await window.studio.previewTrelloBoard({ projectId, boardId: selectedBoard }) : await window.studio.previewTrelloImport({ projectId, json });
      setPreview(next); setPreviewMode(mode); setPreviewBoardId(mode === 'live' ? selectedBoard : ''); setSelectedIds(defaultTrelloSelection(next)); setPage(0); setColumnByListId(null); setOwnLabels({}); setLabelError('');
    } catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  function switchTarget(next: 'cards' | 'ideas') {
    setTarget(next); clearPreview();
    if (mode === 'file' && json) void inspect(json, next === 'ideas');
  }

  const boardPreview = () => previewMode === 'live' ? window.studio.previewTrelloBoard({ projectId, boardId: previewBoardId }) : window.studio.previewTrelloImport({ projectId, json });

  async function accept() {
    if (!preview || !previewMode || previewMode === 'file' && !json || previewMode === 'live' && !previewBoardId || !ideasTarget && !columnId || selectedIds.length === 0) return;
    setBusy('accept'); setError(''); setLabelError(''); setResult(null);
    const labelNames = preview.labels ? trelloLabelNames(same, ownLabels) : undefined;
    try {
      const accepted = ideasTarget
        ? previewMode === 'live'
          ? await window.studio.acceptTrelloBoardIdeas({ projectId, category, boardId: previewBoardId, fingerprint: preview.fingerprint, sourceIds: selectedIds })
          : await window.studio.acceptTrelloIdeas({ projectId, category, json, fingerprint: preview.fingerprint, sourceIds: selectedIds })
        : previewMode === 'live'
          ? await window.studio.acceptTrelloBoard({ projectId, columnId, columnByListId: columnByListId ?? undefined, labelNames, boardId: previewBoardId, fingerprint: preview.fingerprint, sourceIds: selectedIds })
          : await window.studio.acceptTrelloImport({ projectId, columnId, columnByListId: columnByListId ?? undefined, labelNames, json, fingerprint: preview.fingerprint, sourceIds: selectedIds });
      setResult(accepted); setSelectedIds([]);
      setComparison(null); setReconciled(false);
      if (ideasTarget) await onIdeasImported?.(); else await mutate(async () => accepted);
      const refreshed = ideasTarget
        ? previewMode === 'live' ? await window.studio.previewTrelloBoardIdeas({ projectId, boardId: previewBoardId }) : await window.studio.previewTrelloIdeas({ projectId, json })
        : await boardPreview();
      setPreview(refreshed);
      setColumnByListId((old) => old ? Object.fromEntries(Object.entries(suggestedTrelloListColumns(refreshed, columns, columnId)).map(([listId, suggested]) => [listId, old[listId] ?? suggested])) : null);
    } catch (reason) {
      if (!isLabelProblem(reason)) setError(problem(reason));
      else {
        setLabelError(labelProblem(reason, language));
        if (coreMessage(reason).includes(PROJECT_LABEL_REFUSED.changed)) {
          try { setPreview(await boardPreview()); }
          catch (failed) { setError(problem(failed)); }
        }
      }
    }
    finally { setBusy(null); }
  }

  async function compareSource(sourceId: string) {
    if (!ideasTarget || !previewMode) return;
    setBusy('compare'); setError(''); setComparison(null); setReconciled(false);
    try {
      const next = previewMode === 'live'
        ? await window.studio.compareTrelloBoardIdea({ projectId, boardId: previewBoardId, sourceId })
        : await window.studio.compareTrelloIdea({ projectId, json, sourceId });
      setComparison(next); setCopyTitle(false); setCopyBody(false);
    } catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  async function applySource() {
    if (!comparison || !previewMode || !copyTitle && !copyBody) return;
    setBusy('reconcile'); setError(''); setReconciled(false);
    const fields = { projectId, sourceId: comparison.sourceId, fingerprint: comparison.fingerprint,
      localSignature: comparison.localSignature, copyTitle, copyBody };
    try {
      const next = previewMode === 'live'
        ? await window.studio.applyTrelloBoardIdeaSource({ ...fields, boardId: previewBoardId })
        : await window.studio.applyTrelloIdeaSource({ ...fields, json });
      await onIdeasImported?.();
      const refreshed = previewMode === 'live'
        ? await window.studio.previewTrelloBoardIdeas({ projectId, boardId: previewBoardId })
        : await window.studio.previewTrelloIdeas({ projectId, json });
      setPreview(refreshed); setComparison(next); setCopyTitle(false); setCopyBody(false); setReconciled(true);
    } catch (reason) { setError(problem(reason)); }
    finally { setBusy(null); }
  }

  function toggle(sourceId: string) {
    setSelectedIds((old) => old.includes(sourceId) ? old.filter((id) => id !== sourceId) : [...old, sourceId]);
  }

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && busy === null) onClose(); }}>
    <section className="dialog wide trello-import-dialog" role="dialog" aria-modal="true" aria-labelledby="trello-import-title">
      <div className="dialog-heading"><div><small>{t(ideasTarget ? 'kickerIdeas' : 'kickerBoard')}</small><h2 id="trello-import-title">{t(ideasTarget ? 'titleIdeas' : 'titleBoard')}</h2></div><button className="icon-button" type="button" aria-label={t('close')} disabled={busy !== null} onClick={onClose}><X size={18} /></button></div>
      <p className="field-help">{t('intro')}</p>
      <div className="trello-destination"><span>{t('where')}</span><div role="group" aria-label={t('destination')}><button type="button" aria-pressed={ideasTarget} disabled={busy !== null} onClick={() => switchTarget('ideas')}>{t('toIdeas')} <small>{t('toIdeasNote')}</small></button><button type="button" aria-pressed={!ideasTarget} disabled={busy !== null} onClick={() => switchTarget('cards')}>{t('toBoard')} <small>{t('toBoardNote')}</small></button></div><p>{t(ideasTarget ? 'ideasHint' : 'boardHint')}</p></div>
      <div className="trello-source-tabs" role="group" aria-label={t('source')}>{(connection?.connected || signInAvailable || !connection ? ['live', 'file'] as const : ['file', 'live'] as const).map(way =>
        <button key={way} type="button" className={mode === way ? 'secondary-button active' : 'secondary-button'} aria-pressed={mode === way} disabled={busy !== null} onClick={() => { setMode(way); clearPreview(); }}>{t(way === 'live' ? 'connectTab' : 'fileTab')}</button>)}</div>
      {mode === 'live' ? connection?.connected ? <div className="trello-live-source"><div className="trello-account-row"><span>{t('connected')} <strong>{connection.memberName}</strong></span><button className="text-button" type="button" disabled={busy !== null} onClick={() => void disconnect()}>{t('disconnect')}</button></div><label>{t('chooseBoard')}<select value={boardId} disabled={busy !== null || boards.length === 0} onChange={(event) => { setBoardId(event.target.value); clearPreview(); }}>{boards.length ? boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>) : <option value="">{t('noBoards')}</option>}</select></label><div className="trello-source-actions"><button className="secondary-button" type="button" disabled={busy !== null} onClick={() => void refreshBoards()}>{t('refreshBoards')}</button><button className="primary-button" type="button" disabled={busy !== null || !boardId} onClick={() => void inspect(json)}>{busy === 'preview' ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />} {t('showCards')}</button></div></div>
        : <div className="trello-live-source">{signInAvailable ? <><p className="field-help">{t('signInHint')}</p><div className="trello-signin-actions"><button className="primary-button" type="button" disabled={busy !== null} onClick={() => void signIn()}>{busy === 'signin' ? <LoaderCircle size={15} className="spin" /> : null} {t('signIn')}</button>{busy === 'signin' ? <button className="secondary-button" type="button" onClick={() => void cancelSignIn()}>{t('cancelSignIn')}</button> : null}</div></> : <p className="field-help">{t('noSignIn')}</p>}<details className="trello-advanced"><summary>{t('ownKey')}</summary><div className="trello-advanced-body"><p className="field-help">{t('ownKeyHint')}</p><button className="text-button" type="button" disabled={busy !== null} onClick={() => void openAppAdmin()}>{t('openAdmin')}</button><label>{t('apiKey')}<input value={key} onChange={(event) => setKey(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy !== null} /></label><button className="secondary-button" type="button" disabled={busy !== null || !key.trim()} onClick={() => void openAuthorization()}>{t('authorize')}</button><label>{t('token')}<input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy !== null} /></label><button className="secondary-button" type="button" disabled={busy !== null || !key.trim() || !token.trim()} onClick={() => void connect()}>{busy === 'connect' ? <LoaderCircle size={15} className="spin" /> : null} {t('saveConnection')}</button></div></details></div>
      : mode === 'file' ? <div className="trello-live-source">{fileName ? null : <p className="field-help">{t('fileHint')}</p>}<label className="trello-file-label" data-chosen={Boolean(fileName) || undefined}>{busy === 'read' || busy === 'preview' ? <LoaderCircle size={18} className="spin" aria-hidden /> : <FileJson2 size={18} aria-hidden />}
          <span><strong>{t('chooseFile')}</strong><small>{fileName ? <bdi>{fileName}</bdi> : t('fileLimit')}</small></span><input type="file" accept=".json,application/json" onChange={(event) => void readFile(event)} disabled={busy !== null} /></label>
        {json && !preview && busy === null ? <button className="secondary-button" type="button" onClick={() => void inspect(json)}><Upload size={15} /> {t('checkFile')}</button> : null}</div> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {preview ? <div className="trello-preview">
        <div className="trello-preview-head"><div><h3>{preview.boardName ?? t('boardFallback')}</h3><p>{boardCount(language, 'cards', preview.total)} · {t('importable', { n: preview.eligible })}{preview.duplicates ? ` · ${t('duplicates', { n: preview.duplicates })}` : null}</p></div></div>
        {ideasTarget ? <details className="trello-advanced"><summary>{t('sortNow')}</summary><label>{t('area')}<select value={category} disabled={busy !== null} onChange={(event) => setCategory(event.target.value as IdeaCategory)}><option value="idea">{ideasCopy[language].idea}</option><option value="backlog">{ideasCopy[language].backlog}</option><option value="roadmap">{ideasCopy[language].roadmap}</option></select></label><p className="field-help">{t('areaHint')}</p></details>
          : <><label>{t(columnByListId ? 'targetRest' : 'target')}<select value={columnId} onChange={(event) => setColumnId(event.target.value)} disabled={busy !== null}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>{sourceLists.length > 0 ? <div className="trello-list-mapping"><label><input type="checkbox" checked={columnByListId !== null} disabled={busy !== null} onChange={(event) => setColumnByListId(event.target.checked ? suggestedTrelloListColumns(preview, columns, columnId) : null)} /> {t('mapLists')}</label>{columnByListId ? <div className="trello-list-mapping-rows">{sourceLists.map(([listId, listName]) => { const count = preview.cards.filter((card) => card.listId === listId).length; return <label key={listId}><span>{listName || t('unnamedList')} <small>({boardCount(language, 'cards', count)})</small></span><select aria-label={t('targetFor', { name: listName || t('unnamedList') })} value={columnByListId[listId] ?? columnId} disabled={busy !== null} onChange={(event) => setColumnByListId((old) => ({ ...old, [listId]: event.target.value }))}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>; })}</div> : null}</div> : null}</>}
        <p className="field-help">{ideasTarget ? t('ideasEffect') : `${t(columnByListId ? 'mappedEffect' : 'oneEffect')} ${t('keepArchived')}`} {t('archivedOff')}</p>
        <div className="trello-selection-row"><span>{t('chosen', { all: selectedIds.length, page: selectedOnPage })}</span><button className="text-button" type="button" onClick={() => setSelectedIds([])} disabled={busy !== null || selectedIds.length === 0}>{t('clear')}</button><button className="text-button" type="button" onClick={() => setSelectedIds((old) => [...new Set([...old, ...shown.filter(importable).map((card) => card.sourceId)])])} disabled={busy !== null || shown.length === 0}>{t('choosePage')}</button></div>
        <label className="sr-only" htmlFor="trello-filter">{t('filter')}</label><input id="trello-filter" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }} placeholder={t('filterHint')} />
        {selectedMatches.length < selectedIds.length && <div className="trello-selection-row">
          <span role="status">{t('outside')} · {selectedIds.length - selectedMatches.length}</span>
          <button type="button" className="text-button" disabled={busy !== null} onClick={() => setSelectedIds(selectedMatches)}>
            {t('keepMatches')}
          </button>
        </div>}
        <div ref={cardListRef} className="trello-card-list" aria-label={t('list')}>{shown.map((card) => <div className="trello-preview-item" key={card.sourceId}>
          <TrelloCardRow card={card} checked={selectedIds.includes(card.sourceId)} disabled={busy !== null} onToggle={() => toggle(card.sourceId)} />
          {ideasTarget && card.importedIdeaId && card.sourceChange ? <button className="text-button" type="button" disabled={busy !== null} onClick={() => void compareSource(card.sourceId)}>{t('compare')}</button> : null}
        </div>)}{matchingCount === 0 ? <p className="list-empty">{t('noMatches')}</p> : null}</div>
        {matchingCount > PAGE_SIZE ? <nav className="trello-preview-pages" aria-label={t('pages')}><span>{t('pageOf', { from: currentPage * PAGE_SIZE + 1, to: Math.min((currentPage + 1) * PAGE_SIZE, matchingCount), total: matchingCount, page: currentPage + 1, pages: pageCount })}</span><div><button className="text-button" type="button" disabled={busy !== null || currentPage === 0} onClick={() => turnPage(currentPage - 1)}>{t('back')}</button><button className="text-button" type="button" disabled={busy !== null || currentPage >= pageCount - 1} onClick={() => turnPage(currentPage + 1)}>{t('next')}</button></div></nav> : null}
        {comparison ? <section className="trello-source-comparison" aria-label={t('comparison')}>
          <div className="trello-compare-heading"><div><h4>{t('comparisonTitle')}</h4><p>{t(comparison.sourceChange === 'changed' ? 'sourceChanged' : comparison.sourceChange === 'same' ? 'sourceSame' : 'sourceUnknown')} {comparison.localChange === 'changed' ? t('localChanged') : comparison.localChange === 'unknown' ? t('localUnknown') : ''}</p></div><button className="text-button" type="button" disabled={busy !== null} onClick={() => setComparison(null)}>{t('closeComparison')}</button></div>
          <div className="trello-compare-columns"><div><h5>{t('trelloNow')}</h5><strong>{comparison.sourceTitle}</strong><pre>{comparison.sourceBody}</pre></div><div><h5>{t('localIdea')}</h5><strong>{comparison.localTitle}</strong><pre>{comparison.localBody}</pre></div></div>
          {comparison.ideaCardId ? <p className="field-help">{t('onBoard')}</p> : null}
          {!comparison.eligible ? <p className="inline-error" role="alert">{comparison.reason ? problem(comparison.reason) : t('notNow')}</p> : <div className="trello-compare-actions"><label><input type="checkbox" checked={copyTitle} disabled={busy !== null} onChange={(event) => setCopyTitle(event.target.checked)} /> {t('copyTitle')}</label><label><input type="checkbox" checked={copyBody} disabled={busy !== null} onChange={(event) => setCopyBody(event.target.checked)} /> {t('copyNotes')}</label><button className="primary-button" type="button" disabled={busy !== null || !copyTitle && !copyBody} onClick={() => void applySource()}>{t('copy')}</button></div>}
          {reconciled ? <p role="status">{t('copied')}</p> : null}
        </section> : null}
        <TrelloSameLabels labels={same} all={preview.labels ?? []} own={ownLabels} error={labelError} disabled={busy !== null}
          onChange={next => { setOwnLabels(next); setLabelError(''); }} />
        <div className="dialog-actions">
          {result ? <p className="trello-import-result" role="status"><Check size={16} aria-hidden />{[trelloImportCount(language, ideasTarget ? 'collected' : 'importedCards', result.created.length),
          result.skippedDuplicateIds.length ? trelloImportCount(language, 'skipped', result.skippedDuplicateIds.length) : ''].filter(Boolean).join(' ')}</p> : null}
          <button className="secondary-button" type="button" disabled={busy !== null} onClick={onClose}>{t(result ? 'close' : 'cancel')}</button>
          {result && !selectedIds.length ? <button className="primary-button" type="button" disabled={busy !== null} onClick={ideasTarget ? onClose : onBoardImported ?? onClose}>{t(ideasTarget ? 'viewIdeas' : 'viewBoard')}</button>
            : <button className="primary-button" type="button" disabled={busy !== null || !ideasTarget && !columnId || selectedIds.length === 0} onClick={() => void accept()}>{busy === 'accept' ? <LoaderCircle size={15} className="spin" /> : null} {
              selectedIds.length ? trelloImportCount(language, ideasTarget ? 'collect' : 'import', selectedIds.length) : t(ideasTarget ? 'collectNone' : 'importNone')}</button>}</div>
      </div> : null}
    </section>
  </div>;
}
