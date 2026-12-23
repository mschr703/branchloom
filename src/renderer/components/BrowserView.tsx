import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, ExternalLink, Globe2, Plus, RotateCw, Trash2, X } from 'lucide-react';
import type { BrowserDiagnostic, BrowserState, ProjectSnapshot } from '../../shared/types';
import type { BugCaptureDraft, BugReplayTarget } from '../../shared/bug-replay';
import { browserOwnerKey, type BrowserOwner } from '../../shared/browser-space';
import { EarlierBrowserTabs } from './EarlierBrowserTabs';
import { browserSpaceCopy } from './browser-space-language';
import { cardPageCopy, pageProblem } from './card-page-language';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useBrowserViewport } from '../use-browser-viewport';
import './browser-diagnostics.css';
import './browser-space.css';

const EMPTY: BrowserState = { tabs: [], activeTabId: null, url: '', title: '', loading: false, canGoBack: false, canGoForward: false, error: null, diagnostics: [], space: { key: '', showsEarlier: false, earlier: null } };
const messageOf = failureText;

export function BrowserView({ active: visible, owner = { kind: 'none' }, shared = false, snapshot = null, onOpenCard, onOpenSettings }: { active: boolean; /** Whose tabs and logins are open. Null until a team identity is known. */ owner?: BrowserOwner | null; shared?: boolean; snapshot?: ProjectSnapshot | null; onOpenCard?: (cardId: string) => Promise<void> | void; onOpenSettings?: () => void }) {
  const language = useUiLanguage(), t = previewLabels(language), s = browserSpaceCopy(language), p = cardPageCopy(language);
  const [latest, setState] = useState<BrowserState>(EMPTY);
  const ownerKey = owner && browserOwnerKey(owner), ready = ownerKey !== null && latest.space.key === ownerKey;
  // Until the main process has switched, the page of the previous project stays out of sight.
  const state = ready ? latest : EMPTY, active = visible && ready;
  const front = state.tabs.find(tab => tab.id === state.activeTabId), card = front?.card, away = front?.window ? card : undefined;
  const canForget = ready && owner?.kind !== 'none' && !state.space.showsEarlier;
  const [forgetting, setForgetting] = useState(false), [removing, setRemoving] = useState(false), forgetButton = useRef<HTMLButtonElement>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedDiagnosticId, setSelectedDiagnosticId] = useState<string | null>(null);
  const [reproduction, setReproduction] = useState('');
  const [columnId, setColumnId] = useState('');
  const [savingDiagnostic, setSavingDiagnostic] = useState(false);
  const [bugRecording, setBugRecording] = useState(false);
  const [bugBusy, setBugBusy] = useState(false);
  const [bugDraft, setBugDraft] = useState<BugCaptureDraft | null>(null);
  const [bugCardId, setBugCardId] = useState('');
  const [bugTargetKind, setBugTargetKind] = useState<BugReplayTarget['kind']>('test-id');
  const [bugTargetValue, setBugTargetValue] = useState('');
  const [bugExpected, setBugExpected] = useState<'visible' | 'hidden'>('visible');
  const viewport = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  useBrowserViewport(viewport, active && !away, reason => setError(messageOf(reason)));

  useEffect(() => {
    if (!window.studio) return;
    let mounted = true;
    const unsubscribe = window.studio.onBrowserState((next) => { if (mounted) setState(next); });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!window.studio || !owner) return;
    let mounted = true;
    setError(''); setNotice(''); setForgetting(false);
    void window.studio.browserUse(owner).then((next) => { if (mounted) setState(next); }).catch((reason: unknown) => {
      if (mounted) setError(messageOf(reason));
    });
    return () => { mounted = false; };
  }, [ownerKey]);

  useEffect(() => {
    if (!editing.current) setAddress(state.url);
  }, [state.url, state.activeTabId]);

  useEffect(() => {
    setSelectedDiagnosticId((old) => state.diagnostics.some((item) => item.id === old) ? old : state.diagnostics[0]?.id ?? null);
  }, [state.diagnostics]);

  useEffect(() => {
    setColumnId((old) => snapshot?.columns.some((item) => item.id === old) ? old : snapshot?.columns.find((item) => item.name.trim().toLowerCase() === 'to do')?.id ?? snapshot?.columns[0]?.id ?? '');
  }, [snapshot?.project.id, snapshot?.columns]);

  useEffect(() => {
    setBugDraft(null); setBugRecording(false); setBugCardId('');
    void window.studio?.discardBugCapture().catch(() => undefined);
  }, [snapshot?.project.id]);

  useEffect(() => { if (!active) setBugRecording(false); }, [active]);

  async function navigate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBugRecording(false);
    setError('');
    setNotice('');
    try { setState(await window.studio.browserNavigate(address)); }
    catch (reason) { setError(messageOf(reason)); }
  }

  async function command(action: () => Promise<BrowserState>) {
    setBugRecording(false);
    setError('');
    setNotice('');
    try { setState(await action()); }
    catch (reason) { setError(messageOf(reason)); }
  }

  function leaveForgetting() { setForgetting(false); forgetButton.current?.focus(); }

  async function forget() {
    if (!owner || removing) return;
    setRemoving(true);
    await command(async () => { const next = await window.studio.browserForget({ owner, confirmed: true }); setNotice(s('forgotten')); return next; });
    setRemoving(false); leaveForgetting();
  }

  async function capture() {
    setError('');
    setNotice('');
    try {
      const result = await window.studio.browserCapture();
      setNotice(t('copied', result.width, result.height));
    } catch (reason) { setError(messageOf(reason)); }
  }

  async function openExternal() {
    setError('');
    setNotice('');
    try {
      await window.studio.browserOpenExternal();
      setNotice(t('externalOpened'));
    } catch (reason) { setError(messageOf(reason)); }
  }

  async function createDiagnosticCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedDiagnosticId || !columnId || savingDiagnostic) return;
    setError('');
    setNotice('');
    setSavingDiagnostic(true);
    try {
      const card = await window.studio.browserCreateDiagnosticCard({ projectId: snapshot.project.id, columnId, diagnosticId: selectedDiagnosticId, reproduction });
      setNotice(t('created'));
      await onOpenCard?.(card.id);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setSavingDiagnostic(false); }
  }

  async function toggleBugRecording() {
    if (!snapshot || bugBusy) return;
    setBugBusy(true); setError(''); setNotice('');
    try {
      if (bugRecording) {
        const draft = await window.studio.stopBugCapture();
        setBugDraft(draft); setBugRecording(false);
        setNotice(t('recorded', draft.actions.length));
      } else {
        await window.studio.startBugCapture(snapshot.project.id);
        setBugDraft(null); setBugRecording(true);
        setNotice(t('recording'));
      }
    } catch (reason) { setBugRecording(false); setError(messageOf(reason)); }
    finally { setBugBusy(false); }
  }

  async function saveBugRecording(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bugDraft || !bugCardId || bugBusy) return;
    setBugBusy(true); setError(''); setNotice('');
    try {
      const scenario = await window.studio.saveBugScenario({ token: bugDraft.token, cardId: bugCardId, actions: bugDraft.actions,
        expectation: { target: { kind: bugTargetKind, value: bugTargetValue.trim() }, state: bugExpected } });
      setBugDraft(null);
      setNotice(t('savedScenario'));
      await onOpenCard?.(scenario.cardId);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBugBusy(false); }
  }

  async function markBugResize() {
    setError(''); setNotice('');
    try { await window.studio.markBugResize(); setNotice(t('sizeStep')); }
    catch (reason) { setError(messageOf(reason)); }
  }

  return <section className="browser-page" aria-label={t('browser')}>
    <div className="browser-tabbar" role="tablist" aria-label={t('tabs')}>
      {state.tabs.map((tab, index) => <div className={tab.id === state.activeTabId ? 'browser-tab active' : 'browser-tab'} key={tab.id}>
        <button type="button" role="tab" aria-selected={tab.id === state.activeTabId} aria-label={t('selectTab', (tab.card ? `${tab.card.title} · ` : '') + tab.title || tab.url || t('newTab') + ' ' + (index + 1))} className="browser-tab-select" onClick={() => void command(() => window.studio.browserSelectTab(tab.id))}>
          <Globe2 size={14} aria-hidden="true" /><span>{tab.card ? `${tab.card.title} · ` : ''}{tab.title || tab.url || t('newTab')}</span>{tab.loading ? <RotateCw size={12} className="spin" aria-label={t('tabLoading')} /> : null}
        </button>
        <button type="button" className="browser-tab-close" title={t('closeTab')} aria-label={t('closeNamed', tab.title || tab.url || t('tab') + ' ' + (index + 1))} onClick={() => void command(() => window.studio.browserCloseTab(tab.id))}><X size={13} /></button>
      </div>)}
      <button type="button" className="browser-tab-add" aria-label={t('newTab')} title={t('newTab')} disabled={!ready} onClick={() => void command(() => window.studio.browserNewTab())}><Plus size={17} /></button>
      {canForget ? <button ref={forgetButton} type="button" className="icon-button browser-forget" aria-label={s('forget')} title={s('forget')} aria-expanded={forgetting} onClick={() => setForgetting(true)}><Trash2 size={16} /></button> : null}
    </div>
    <div className="browser-toolbar">
      <div className="browser-nav-buttons">
        <button type="button" className="icon-button" aria-label={t('back')} title={t('back')} disabled={!state.canGoBack} onClick={() => void command(() => window.studio.browserBack())}><ArrowLeft size={17} /></button>
        <button type="button" className="icon-button" aria-label={t('forward')} title={t('forward')} disabled={!state.canGoForward} onClick={() => void command(() => window.studio.browserForward())}><ArrowRight size={17} /></button>
        <button type="button" className="icon-button" aria-label={t('reload')} title={t('reload')} disabled={!state.url} onClick={() => void command(() => window.studio.browserReload())}><RotateCw size={17} className={state.loading ? 'spin' : undefined} /></button>
        <button type="button" className="icon-button" aria-label={t('copy')} title={t('copyTab')} disabled={!active || Boolean(away) || !state.url || state.loading} onClick={() => void capture()}><Camera size={17} /></button>
        <button type="button" className="icon-button" aria-label={t('external')} title={t('externalPage')} disabled={!active || Boolean(away) || !state.url || state.loading} onClick={() => void openExternal()}><ExternalLink size={17} /></button>
      </div>
      <form className="browser-address" onSubmit={(event) => void navigate(event)}>
        <Globe2 size={17} aria-hidden="true" />
        <label className="sr-only" htmlFor="browser-url">{t('address')}</label>
        <input id="browser-url" type="text" inputMode="url" autoComplete="url" spellCheck={false} value={address} onChange={(event) => setAddress(event.target.value)} onFocus={() => { editing.current = true; }} onBlur={() => { editing.current = false; }} placeholder="https://example.com" />
        <button type="submit" className="secondary-button" disabled={!ready}>{t('navigate')}</button>
      </form>
    </div>
    {ready ? <EarlierBrowserTabs key={`${ownerKey}:${state.space.showsEarlier}`} space={state.space} empty={!state.tabs.length} onDecide={input => command(() => window.studio.browserEarlier(input))} /> : null}
    {canForget && forgetting ? <div className="browser-earlier shown" role="group" aria-label={s('forget')}><p>{s('forgetConfirm')} {s('forgetHint')}</p><div className="browser-earlier-actions">
      <button type="button" className="danger-button small" disabled={removing} onClick={() => void forget()}>{s('confirmRemove')}</button>
      <button type="button" className="secondary-button small" autoFocus disabled={removing} onClick={leaveForgetting}>{s('cancel')}</button></div></div> : null}
    {error || state.error ? <div className="browser-error" role="alert">{error ? shownFailure(language, error) : pageProblem(language, { url: state.url, error: state.error! })}</div> : null}
    {card ? <p className="browser-card-note">{s('card', card.title)}</p> : null}
    {notice ? <div className="browser-notice" role="status">{notice}</div> : null}
    {shared ? <small className="browser-device-note">{t('device')}</small> : <details className="browser-bug-recording">
      <summary>{t('recordBug')}</summary>
      {!bugRecording && !bugDraft ? <p>{t('localOnly')} <code>data-testid</code> {t('recordLimit')}</p> : null}
      <button className="secondary-button small" type="button" disabled={!active || Boolean(away) || !snapshot || !state.url || bugBusy} onClick={() => void toggleBugRecording()}>{bugBusy ? t('busy') : bugRecording ? t('stop') : t('start')}</button>
      {bugRecording ? <button className="text-button" type="button" disabled={bugBusy} onClick={() => void markBugResize()}>{t('mark')}</button> : null}
      {bugDraft ? <form onSubmit={(event) => void saveBugRecording(event)}>
        <p className="browser-bug-source">{bugDraft.url} {t('startSize')} {bugDraft.width} × {bugDraft.height} px</p>
        <p className="browser-bug-source">{bugDraft.diagnostics.length ? t('diagnostics', bugDraft.diagnostics.map((item) => item.category + (item.line ? t('line', item.line) : '')).join(', ')) : t('noErrors')} {t('noMessages')}</p>
        <ol>{bugDraft.actions.map((step, index) => <li key={`${index}-${step.kind}`}><span>{step.kind === 'click' ? t('clickTarget', step.target.kind === 'test-id' ? 'data-testid' : 'ID', step.target.value) : t('window', step.width, step.height)}</span>{step.kind === 'click' ? <button className="text-button" type="button" disabled={bugBusy} onClick={() => { setBugTargetKind(step.target.kind); setBugTargetValue(step.target.value); }}>{t('useTarget')}</button> : null}<button className="text-button" type="button" disabled={bugBusy} onClick={() => setBugDraft((current) => current ? { ...current, actions: current.actions.filter((_item, at) => at !== index) } : null)}>{t('remove')}</button></li>)}</ol>
        <label>{t('saveTo')}<select value={bugCardId} required disabled={bugBusy} onChange={(event) => setBugCardId(event.target.value)}><option value="">{t('pickCard')}</option>{snapshot?.cards.filter((card) => !card.archivedAt).map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
        <div className="browser-bug-expectation"><label>{t('element')}<select value={bugTargetKind} disabled={bugBusy} onChange={(event) => setBugTargetKind(event.target.value as BugReplayTarget['kind'])}><option value="test-id">data-testid</option><option value="id">ID</option></select></label><label>{t('identifier')}<input value={bugTargetValue} required maxLength={80} disabled={bugBusy} onChange={(event) => setBugTargetValue(event.target.value)} placeholder="filter-button" /></label><label>{t('expectation')}<select value={bugExpected} disabled={bugBusy} onChange={(event) => setBugExpected(event.target.value as 'visible' | 'hidden')}><option value="visible">{t('visible')}</option><option value="hidden">{t('hidden')}</option></select></label></div>
        <button className="secondary-button" type="submit" disabled={bugBusy || !bugCardId || !bugTargetValue.trim() || !bugDraft.actions.length}>{t('saveCard')}</button>
      </form> : null}
      {!snapshot ? <small>{t('chooseProject')}</small> : null}
    </details>}
    {state.diagnostics.length ? <BrowserDiagnostics readOnly={shared} diagnostics={state.diagnostics} selectedId={selectedDiagnosticId} snapshot={snapshot} columnId={columnId} reproduction={reproduction} saving={savingDiagnostic} onSelect={setSelectedDiagnosticId} onColumn={setColumnId} onReproduction={setReproduction} onCreate={(event) => void createDiagnosticCard(event)} /> : null}
    <div className="browser-viewport" ref={viewport}>
      {away ? <div className="browser-empty"><Globe2 size={30} /><h2>{p('away')}</h2><p>{p('awayHint')}</p>
        <button type="button" className="secondary-button" onClick={() => void command(() => window.studio.cardPageWindow({ cardId: away.id, action: 'focus' }))}>{p('showWindow')}</button>
        <button type="button" className="text-button" onClick={() => void command(() => window.studio.cardPageWindow({ cardId: away.id, action: 'dock' }))}>{p('dock')}</button></div> : null}
      {!state.url ? <div className="browser-empty"><Globe2 size={30} /><h2>{t('preview')}</h2><p>{owner ? <>{t('manualOpen')}{!shared && t('accessHint')}</> : s('waiting')}</p>{onOpenSettings ? <button className="text-button" type="button" onClick={onOpenSettings}>{t('settings')}</button> : null}</div> : null}
    </div>
  </section>;
}

export function BrowserDiagnostics({ readOnly = false, diagnostics, selectedId, snapshot, columnId, reproduction, saving, onSelect, onColumn, onReproduction, onCreate }: {
  readOnly?: boolean;
  diagnostics: BrowserDiagnostic[]; selectedId: string | null; snapshot: ProjectSnapshot | null; columnId: string; reproduction: string; saving: boolean;
  onSelect: (id: string) => void; onColumn: (id: string) => void; onReproduction: (value: string) => void; onCreate: (event: React.FormEvent<HTMLFormElement>) => void;
}) {
  const t = previewLabels(useUiLanguage());
  return <details className="browser-diagnostics" ><summary>{t('errorCount', diagnostics.length)}</summary>
      <p>{t('errorScope')}{!readOnly && t('cardConsent')}</p>
      <form onSubmit={readOnly ? (event) => event.preventDefault() : onCreate}>
        <label>{t('pickError')}<select value={selectedId ?? ''} onChange={(event) => onSelect(event.target.value)}>{diagnostics.map((item) => <option key={item.id} value={item.id}>{item.kind === 'console' ? t('console') : t('load')} · {item.message.slice(0, 100)}</option>)}</select></label>
        {diagnostics.filter((item) => item.id === selectedId).map((item) => <div className="browser-diagnostic-source" key={item.id}><strong>{item.message}</strong><small>{item.pageUrl}{item.sourceUrl ? ` · ${item.sourceUrl}${item.line ? `:${item.line}` : ''}` : ''}</small></div>)}
        {!readOnly && <>
          <label>{t('reproduce')}<textarea rows={2} maxLength={2_000} value={reproduction} onChange={(event) => onReproduction(event.target.value)} placeholder={t('reproductionHint')} /></label>
          <div className="browser-diagnostic-action"><label>{t('column')}<select value={columnId} disabled={!snapshot || saving} onChange={(event) => onColumn(event.target.value)}>{snapshot?.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><button className="secondary-button" type="submit" disabled={!snapshot || !columnId || saving}>{saving ? t('saving') : t('create')}</button></div>
          {!snapshot ? <small>{t('projectForCard')}</small> : null}
        </>}
      </form>
    </details>;
}
