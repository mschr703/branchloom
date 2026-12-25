import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { languageLocale } from '../language';
import { failureText } from '../failure-text';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Images, ListChecks, MessageCircle, MousePointer2, ScanSearch, Shapes } from 'lucide-react';
import type { DesignInspectionState, DesignSelection } from '../../shared/design-inspection';
import type { DesignStateRoute } from '../../shared/design-state-routes';
import type { DesignA11yCheck } from '../../shared/design-a11y';
import { ComponentCatalogPanel } from './ComponentCatalogPanel';
import { ThemeTokensPanel } from './ThemeTokensPanel';
import { DesignViewportCanvas } from './DesignViewportCanvas';
import { DesignStateRoutes } from './DesignStateRoutes';
import { DesignVoiceTask } from './DesignVoiceTask';
import { DesignElementStyleEditor } from './DesignElementStyleEditor';
import { TaskWireframeEditor } from './TaskWireframeEditor';
import { DesignProjectOverview } from './DesignProjectOverview';
import { DesignGuidePanel, hasLocalDesignInput } from './DesignGuidePanel';
import { ProjectStyle } from './ProjectStyle';
import { useAimedAt } from '../creation-aim';
import { CreationStudio } from './CreationStudio';
import { DesignProofs } from './DesignProofs';
import { useDesignToolText } from './design-tool-phrases-language';
import { TeamDesignProofs } from './TeamDesignProofs';
import type { Card, Column, ProjectQaCapture, ProjectQaCaptureIndex, QueueState } from '../../shared/types';
import type { ProjectWireframeIndex } from '../../shared/card-wireframe';
import './design-inspection.css';

const emptyState: DesignInspectionState = { projectId: null, sourceUrl: null, ready: false, armed: false, themePreview: null };
const nextFrameOrTimeout = (): Promise<void> => new Promise((resolve) => {
  let done = false;
  let frame = 0;
  const finish = () => { if (done) return; done = true; clearTimeout(timer); cancelAnimationFrame(frame); resolve(); };
  const timer = setTimeout(finish, 150);
  frame = requestAnimationFrame(finish);
});

export function DesignInspectionView({ projectId, workspaceId, active, cards, startCardId, startChat, columns, queueState, onOpenCard,
  onOpenQaReport, onOpenQaSetup, onCreated, onOpenAgents, registerLeaveGuard }: {
  projectId: string; active: boolean; cards: Card[]; startCardId?: string | null; columns: Column[]; queueState: QueueState;
  onOpenCard: (cardId: string) => void | Promise<void>;
  onOpenQaReport?: (cardId: string, reportId: string) => void;
  onOpenQaSetup?: (cardId: string) => void;
  onOpenAgents?: () => void;
  startChat?: boolean;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  workspaceId?: string;
  onCreated: () => void | Promise<void>;
}) {
  const language = useUiLanguage();
  const t = previewLabels(language);
  const { message } = useDesignToolText();
  const [url, setUrl] = useState('');
  const [selector, setSelector] = useState('');
  const [state, setState] = useState<DesignInspectionState>(emptyState);
  const [selections, setSelections] = useState<DesignSelection[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [a11yCheck, setA11yCheck] = useState<DesignA11yCheck | null>(null);
  const [a11yBusyId, setA11yBusyId] = useState<string | null>(null);
  const [a11yError, setA11yError] = useState<{ id: string; message: string } | null>(null);
  const [voiceSelectionId, setVoiceSelectionId] = useState<string | null>(null);
  const [styleRequest, setStyleRequest] = useState<{ selectionId: string; description: string } | null>(null);
  const [wireframeFocus, setWireframeFocus] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<'overview' | 'draft' | 'preview' | 'chat' | 'rules' | 'style' | 'create'>(() =>
    startCardId ? 'draft' : startChat || hasLocalDesignInput(projectId) ? 'chat' : 'overview');
  const [guideOpened, setGuideOpened] = useState(workspaceMode === 'chat'), beforeStyle = useRef<'overview' | 'chat' | 'rules' | 'create'>('overview'), [createOpened, setCreateOpened] = useState(false);
  const [openedCardId, setOpenedCardId] = useState<string | null>(startCardId ?? null);
  const [referenceCapture, setReferenceCapture] = useState<{ capture: ProjectQaCapture; image: string } | null>(null);
  const [editorOpenRevision, setEditorOpenRevision] = useState(0);
  const [wireframeIndex, setWireframeIndex] = useState<{ projectId: string; index: ProjectWireframeIndex } | null>(null);
  const [wireframeIndexError, setWireframeIndexError] = useState('');
  const [wireframeIndexLoading, setWireframeIndexLoading] = useState(false);
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [qaCaptureIndex, setQaCaptureIndex] = useState<{ projectId: string; index: ProjectQaCaptureIndex } | null>(null);
  const [qaCaptureError, setQaCaptureError] = useState('');
  const [qaCaptureLoading, setQaCaptureLoading] = useState(false);
  const [selectionLoading, setSelectionLoading] = useState(false);
  const [selectionError, setSelectionError] = useState('');
  const selectionVersion = useRef(0);
  const [focusPending, setFocusPending] = useState(false);
  const focusTransition = useRef(false);
  const focused = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);
  const currentProject = useRef(projectId);
  currentProject.current = projectId;

  const syncBounds = useCallback(async () => {
    if (focused.current || workspaceMode !== 'preview') return;
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    try { await window.studio.designInspectionSetBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }); }
    catch (reason) { setError(failureText(reason)); }
  }, [workspaceMode]);

  async function changeWireframeFocus(next: boolean) {
    if (focusTransition.current || next === focused.current) return;
    if (next && (!active || busy || state.armed)) return;
    focusTransition.current = true;
    setFocusPending(true);
    try {
      focused.current = next;
      if (next) await window.studio.designInspectionSetBounds(null);
      setWireframeFocus(next);
      setWorkspaceMode('draft');
    } catch (reason) {
      focused.current = !next;
      setError(failureText(reason));
    } finally {
      focusTransition.current = false;
      setFocusPending(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    focused.current = false;
    setWireframeFocus(false);
    const resumeGuide = !startCardId && (startChat || hasLocalDesignInput(projectId));
    setWorkspaceMode(startCardId ? 'draft' : resumeGuide ? 'chat' : 'overview');
    setGuideOpened(resumeGuide);
    setOpenedCardId(startCardId ?? null);
    setReferenceCapture(null);
    setWireframeIndex(null); setWireframeIndexError(''); setQaCaptureIndex(null); setQaCaptureError('');
    setSelections([]); setState(emptyState); setError(''); setUrl(''); setSelector(''); setA11yCheck(null); setA11yError(null); setA11yBusyId(null); setVoiceSelectionId(null); setStyleRequest(null);
    const unsubscribe = window.studio.onDesignSelection((selection) => {
      if (!mounted || selection.projectId !== projectId) return;
      selectionVersion.current += 1; setSelectionError('');
      setSelections((items) => [selection, ...items.filter((item) => item.id !== selection.id)].slice(0, 20));
      setA11yCheck(null); setA11yError(null);
      setVoiceSelectionId(null); setStyleRequest(null);
      setState((old) => ({ ...old, armed: false }));
    });
    return () => { mounted = false; unsubscribe(); void window.studio.designInspectionSetVisible(false).catch(() => undefined); };
  }, [projectId]);

  useEffect(() => {
    if (!startCardId) return;
    setOpenedCardId(startCardId);
    setWorkspaceMode('draft');
  }, [startCardId]);

  useEffect(() => {
    if (!active || workspaceMode !== 'overview') return;
    let mounted = true;
    setWireframeIndexLoading(true); setWireframeIndexError('');
    void window.studio.listProjectWireframes(projectId).then((index) => { if (mounted) setWireframeIndex({ projectId, index }); })
      .catch((reason: unknown) => { if (mounted) { setWireframeIndex(null); setWireframeIndexError(failureText(reason)); } })
      .finally(() => { if (mounted) setWireframeIndexLoading(false); });
    return () => { mounted = false; };
  }, [projectId, active, workspaceMode, overviewRevision]);

  useEffect(() => {
    if (!active || workspaceMode !== 'overview') return;
    let mounted = true;
    setQaCaptureLoading(true); setQaCaptureError('');
    void window.studio.listProjectQaCaptures(projectId).then((index) => { if (mounted) setQaCaptureIndex({ projectId, index }); })
      .catch((reason: unknown) => { if (mounted) { setQaCaptureIndex(null); setQaCaptureError(failureText(reason)); } })
      .finally(() => { if (mounted) setQaCaptureLoading(false); });
    return () => { mounted = false; };
  }, [projectId, active, workspaceMode, overviewRevision]);

  useEffect(() => {
    let mounted = true;
    const version = selectionVersion.current;
    setSelectionLoading(true); setSelectionError('');
    void window.studio.designSelections(projectId).then((items) => {
      // A newer element picked in the preview takes precedence over this read.
      if (mounted && selectionVersion.current === version) setSelections(items);
    }).catch((reason: unknown) => {
      if (mounted && selectionVersion.current === version) setSelectionError(failureText(reason));
    }).finally(() => { if (mounted) setSelectionLoading(false); });
    return () => { mounted = false; };
  }, [projectId, overviewRevision]);

  useEffect(() => {
    if (!active) { setA11yCheck(null); setA11yError(null); setVoiceSelectionId(null); setStyleRequest(null); void window.studio.designInspectionSetVisible(false).then(setState).catch(() => undefined); return; }
    void window.studio.designInspectionSetVisible(true).then(setState).catch((reason: unknown) => setError(failureText(reason)));
    return () => { void window.studio.designInspectionSetVisible(false).catch(() => undefined); };
  }, [active]);

  useEffect(() => {
    if (!active || wireframeFocus || workspaceMode !== 'preview') {
      void window.studio.designInspectionSetBounds(null).catch((reason: unknown) => setError(failureText(reason)));
      return;
    }
    const element = viewport.current;
    if (!element) return;
    let scheduled = 0;
    const update = () => { cancelAnimationFrame(scheduled); scheduled = requestAnimationFrame(() => { void syncBounds(); }); };
    const observer = new ResizeObserver(update);
    const intersection = new IntersectionObserver(update);
    observer.observe(element);
    intersection.observe(element);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    update();
    return () => { cancelAnimationFrame(scheduled); observer.disconnect(); intersection.disconnect(); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [active, wireframeFocus, workspaceMode, syncBounds]);

  useEffect(() => {
    if (!styleRequest || voiceSelectionId !== styleRequest.selectionId) return;
    const frame = requestAnimationFrame(() => document.querySelector('.design-voice-task')?.scrollIntoView?.({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [styleRequest, voiceSelectionId]);

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setA11yCheck(null); setA11yError(null);
    setPreviewRevision((value) => value + 1);
    try {
      setState(await window.studio.designInspectionStart({ projectId, url }));
      await nextFrameOrTimeout();
      viewport.current?.scrollIntoView({ block: 'nearest' });
      await nextFrameOrTimeout();
      await syncBounds();
    }
    catch (reason) { setState(emptyState); setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function openStateRoute(route: DesignStateRoute) {
    if (busy || a11yBusyId || !active) throw new Error(t('wait'));
    setBusy(true); setError(''); setA11yCheck(null); setA11yError(null);
    try {
      const opened = await window.studio.openDesignStateRoute({ projectId, kind: route.kind });
      if (currentProject.current !== projectId) return;
      setState(opened); setUrl(route.url); setPreviewRevision((value) => value + 1); setA11yCheck(null); setA11yError(null);
    } catch (reason) {
      const current = await window.studio.designInspectionState().catch(() => emptyState);
      if (currentProject.current === projectId) setState(current);
      throw reason;
    } finally { if (currentProject.current === projectId) setBusy(false); }
  }

  async function arm() {
    setError('');
    try {
      viewport.current?.scrollIntoView({ block: 'nearest' });
      await nextFrameOrTimeout();
      const rect = viewport.current?.getBoundingClientRect();
      if (!rect) throw new Error(t('invisible'));
      await window.studio.designInspectionSetBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      setState(await window.studio.designInspectionArm(projectId));
    }
    catch (reason) { setError(failureText(reason)); }
  }

  async function selectBySelector(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state.ready || busy) return;
    setBusy(true); setError('');
    try { await window.studio.designInspectionSelectSelector({ projectId, selector }); setState((old) => ({ ...old, armed: false })); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function checkA11y(selection: DesignSelection) {
    if (a11yBusyId) return;
    setA11yBusyId(selection.id); setA11yCheck(null); setA11yError(null);
    try {
      const result = await window.studio.designInspectionCheckA11y({ projectId, selectionId: selection.id });
      if (currentProject.current === projectId) setA11yCheck(result);
    } catch (reason) { if (currentProject.current === projectId) setA11yError({ id: selection.id, message: failureText(reason) }); }
    finally { if (currentProject.current === projectId) setA11yBusyId(null); }
  }

  const previewActive = active && !wireframeFocus && workspaceMode === 'preview';
  useAimedAt(projectId, () => { setWireframeFocus(false); setCreateOpened(true); setWorkspaceMode('create'); });
  const openGuide = (mode: 'chat' | 'rules') => { setGuideOpened(true); setWorkspaceMode(mode); };
  return <section className={`design-inspection${wireframeFocus ? ' wireframe-focus' : ''}`} aria-label={t('workspace')} data-mode={workspaceMode}>
    {!wireframeFocus ? <nav className="design-workspace-modes" aria-label={t('choose')}>
      <h2>{t('title')}</h2>
      <button type="button" data-design-view="chat" title={t('talk')} aria-pressed={workspaceMode === 'chat'} onClick={() => openGuide('chat')}><MessageCircle size={16} aria-hidden />{t('chat')}</button>
      <button type="button" data-design-view="rules" aria-pressed={workspaceMode === 'rules'} onClick={() => openGuide('rules')}><ListChecks size={16} aria-hidden />{t('rules')}</button>
      <button type="button" data-design-view="overview" aria-pressed={workspaceMode === 'overview' || workspaceMode === 'draft'} onClick={() => setWorkspaceMode('overview')}><Images size={16} aria-hidden />{t('overview')}</button>
      <button type="button" data-design-view="create" aria-pressed={workspaceMode === 'create'} onClick={() => { setCreateOpened(true); setWorkspaceMode('create'); }}><Shapes size={16} aria-hidden />{t('make')}</button>
      <button type="button" data-design-view="preview" aria-pressed={workspaceMode === 'preview'} onClick={() => setWorkspaceMode('preview')}><ScanSearch size={16} aria-hidden />{t('inspect')}{state.ready ? <span aria-label={t('opened')} className="design-workspace-preview-indicator" /> : null}</button>
    </nav> : null}
    {!wireframeFocus && workspaceMode !== 'draft' && workspaceMode !== 'preview' && <ProjectStyle scope={{ projectId }} open={workspaceMode === 'style'} onOpenAgents={onOpenAgents}
      onOpen={() => { if (workspaceMode !== 'style') beforeStyle.current = workspaceMode; setWorkspaceMode('style'); }} onClose={() => setWorkspaceMode(beforeStyle.current)} />}
    {createOpened && <div hidden={workspaceMode !== 'create'}><CreationStudio scope={{ projectId }} host={workspaceId} cards={cards} onOpenCard={id => void onOpenCard(id)} onOpenAgents={onOpenAgents} /></div>}
    {guideOpened && <div hidden={workspaceMode !== 'chat' && workspaceMode !== 'rules'}><DesignGuidePanel key={JSON.stringify([projectId, workspaceId])} projectId={projectId}
      view={workspaceMode === 'chat' ? 'chat' : 'rules'} onView={openGuide}
      registerLeaveGuard={registerLeaveGuard} onOpenAgents={onOpenAgents} /></div>}
    <div hidden={workspaceMode !== 'overview'}>
      {workspaceMode === 'overview' && active && <DesignProofs key={`proofs-${projectId}`} projectId={projectId}
        onOpenCard={onOpenCard} onQa={onOpenQaSetup} refresh={overviewRevision} />}
      {workspaceMode === 'overview' && active && workspaceId &&
        <TeamDesignProofs hosted key={[workspaceId, projectId, overviewRevision].join('/')} scope={{ workspaceId, projectId }} onOpenCard={onOpenCard} />}
      <DesignProjectOverview key={projectId} cards={cards}
        index={wireframeIndex?.projectId === projectId ? wireframeIndex.index : null}
        captures={qaCaptureIndex?.projectId === projectId ? qaCaptureIndex.index : null}
        selections={selections.filter((item) => item.projectId === projectId)}
        loading={wireframeIndexLoading} error={wireframeIndexError}
        captureLoading={qaCaptureLoading} captureError={qaCaptureError}
        selectionLoading={selectionLoading} selectionError={selectionError}
        onRefresh={() => setOverviewRevision((value) => value + 1)}
        onOpenDraft={(cardId) => {
          if (!cardId) { setWorkspaceMode('draft'); return; }
          setReferenceCapture(null); setOpenedCardId(cardId ?? null);
          setEditorOpenRevision((value) => value + 1); setWorkspaceMode('draft');
          if (cardId && wireframeIndex?.index.items.some((item) => item.cardId === cardId)) void changeWireframeFocus(true);
        }}
        onOpenQaReport={onOpenQaReport ?? onOpenCard}
        onOpenQaSetup={onOpenQaSetup ?? onOpenCard}
        onOpenReference={(capture, image) => {
          setReferenceCapture({ capture, image }); setOpenedCardId(capture.cardId);
          setEditorOpenRevision((value) => value + 1); setWorkspaceMode('draft'); void changeWireframeFocus(true);
        }}
        onOpenPreview={() => setWorkspaceMode('preview')} />
    </div>
    <div className="design-workspace-draft" hidden={workspaceMode !== 'draft'}><TaskWireframeEditor key={`${projectId}:${openedCardId ?? 'last'}:${editorOpenRevision}`} projectId={projectId} cards={cards} startCardId={openedCardId} referenceCapture={referenceCapture} focusMode={wireframeFocus} focusPending={focusPending} canEnterFocus={active && !busy && !state.armed} onFocusModeChange={(next) => void changeWireframeFocus(next)} /></div>
    <div className="design-inspection-tools" hidden={!previewActive}>
    <div className="design-inspection-intro"><div><h2>{t('inspection')}</h2><p>{t('inspectionHint')}</p></div></div>
    <form className="design-inspection-toolbar" onSubmit={(event) => void start(event)}>
      <label>{t('url')}<input type="url" required maxLength={2048} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://127.0.0.1:5173/" /></label>
      <button className="secondary-button" type="submit" disabled={busy || !url.trim()}>{busy ? t('opening') : t('open')}</button>
      <button className="primary-button" type="button" disabled={!state.ready || busy || state.armed || !active || Boolean(state.elementPreview)} onClick={() => void arm()}><MousePointer2 size={15} aria-hidden="true" />{state.armed ? t('click') : t('select')}</button>
    </form>
    {error ? <p className="inline-error" role="alert">{message(error)}</p> : null}
    <p className="design-inspection-state" role="status">{state.armed ? t('selectHint') : state.ready ? t('loaded', state.sourceUrl) : t('noPreview')}</p>
    <DesignStateRoutes key={projectId} projectId={projectId} active={previewActive} previewBusy={busy || Boolean(a11yBusyId)} themePreviewActive={Boolean(state.themePreview || state.elementPreview)} onOpen={openStateRoute} />
    <details className="design-inspection-selector"><summary>{t('keyboard')}</summary><form onSubmit={(event) => void selectBySelector(event)}><label>{t('selector')}<input value={selector} maxLength={320} disabled={!state.ready || busy} onChange={(event) => setSelector(event.target.value)} placeholder={t('selectorHint')} /></label><button className="secondary-button" type="submit" disabled={!state.ready || busy || !selector.trim()}>{t('inspectElement')}</button></form></details>
    <div className="design-inspection-live-layout">
      <div className="design-inspection-viewport" ref={viewport} aria-label={t('localDesign')}>{!state.ready ? <p>{t('liveHint')}</p> : null}</div>
      <DesignElementStyleEditor projectId={projectId} selections={selections} state={state} onPreviewState={(next) => { setState(next); setA11yCheck(null); }} onPrepare={(selectionId, description) => { setStyleRequest({ selectionId, description }); setVoiceSelectionId(selectionId); }} />
    </div>
    <DesignViewportCanvas projectId={projectId} ready={state.ready && previewActive} themePreviewActive={Boolean(state.themePreview || state.elementPreview)} revision={previewRevision} />
    <div className="design-inspection-evidence"><h3>{t('elements')}</h3>
      {selections.length === 0 ? <p>{t('noElements')}</p> : <ol>{selections.map((item) => <li key={item.id}>
        <div className="design-inspection-item-head"><strong><code>{item.selector}</code></strong><time dateTime={item.capturedAt}>{new Date(item.capturedAt).toLocaleString(languageLocale(language))}</time></div>
        <p><span>{t('tag')} <code>{item.tag}</code></span><span>{t('source')} {item.sourceUrl}</span>{item.text ? <span>{t('text')} {item.text}</span> : null}</p>
        <dl>{Object.entries(item.styles).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <div className="design-a11y-check">
          <button type="button" className="secondary-button" disabled={!active || !state.ready || busy || Boolean(a11yBusyId)} onClick={() => void checkA11y(item)}>{a11yBusyId === item.id ? t('checking') : t('check')}</button>
          {a11yError?.id === item.id ? <p className="inline-error" role="alert">{message(a11yError.message)}</p> : null}
          {a11yCheck?.selectionId === item.id ? <div className="design-a11y-result" role="status">
            <p>{t('current')} <time dateTime={a11yCheck.checkedAt}>{new Date(a11yCheck.checkedAt).toLocaleString(languageLocale(language))}</time></p>
            <dl>
              <div><dt>{t('contrast')}</dt><dd>{a11yCheck.contrast.ratio === null ? a11yCheck.contrast.reason && message(a11yCheck.contrast.reason) : t('contrastValue', (Math.floor(a11yCheck.contrast.ratio * 1000) / 1000).toFixed(3), t(a11yCheck.contrast.belowBodyTextReference ? 'below' : 'above'))}</dd></div>
              <div><dt>{t('target')}</dt><dd>{!a11yCheck.target.interactive ? t('noTarget') : a11yCheck.target.width === null || a11yCheck.target.height === null ? t('noSize') : t('sizeValue', a11yCheck.target.width, a11yCheck.target.height, t(a11yCheck.target.belowSizeReference ? 'below' : 'above'))}</dd></div>
            </dl>
            <p className="design-a11y-limit">{t('limit')}</p>
          </div> : null}
        </div>
        {item.tokens.length ? <details><summary>{item.tokens.length} {t('css')}</summary><dl>{item.tokens.map((token) => <div key={token.name}><dt>{token.name}</dt><dd>{token.value}</dd></div>)}</dl></details> : <small>{t('noCss')}</small>}
        <div className="design-voice-entry"><button type="button" className="secondary-button" disabled={!active || busy || Boolean(a11yBusyId)} aria-expanded={voiceSelectionId === item.id} onClick={() => { setStyleRequest(null); setVoiceSelectionId((current) => current === item.id ? null : item.id); }}>{voiceSelectionId === item.id ? t('closeRequest') : t('request')}</button></div>
        {active && voiceSelectionId === item.id ? <DesignVoiceTask key={item.id + (styleRequest?.selectionId === item.id ? styleRequest.description : '')} projectId={projectId} selection={item} prefillDescription={styleRequest?.selectionId === item.id ? styleRequest.description : ''} columns={columns} queueState={queueState} onOpenCard={onOpenCard} onCreated={onCreated} onCancel={() => { setVoiceSelectionId(null); setStyleRequest(null); }} /> : null}
      </li>)}</ol>}
    </div>
    <ComponentCatalogPanel projectId={projectId} />
    <ThemeTokensPanel projectId={projectId} previewState={active ? state : emptyState} onPreviewState={(next) => { setState(next); setA11yCheck(null); setA11yError(null); }} />
    <p className="design-inspection-limit">{t('privacy')}</p>
    </div>
  </section>;
}
