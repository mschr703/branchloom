import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Box, ChevronRight, CircleHelp, Cuboid, Folder, Maximize, Minimize, Minus, Mouse, Plus, RotateCcw, Square, X } from 'lucide-react';
import type { ResultModel } from '../../shared/result-models';
import { currentLanguage, type LanguagePreference } from '../language';
import { modelCopy, partCount } from './result-model-language';
import type { createModelScene } from './result-model-scene';
import { useResultModelCamera } from './useResultModelCamera';
import './result-model-viewer.css';

type Props = { models: ResultModel[]; active: boolean; draft?: boolean; opener?: RefObject<HTMLButtonElement | null> | null; language?: LanguagePreference };
type Copy = ReturnType<typeof modelCopy>;
type Status = 'loading' | 'ready' | 'unavailable' | 'failed';
type Scene = ReturnType<typeof createModelScene>;

function nameOf(model: ResultModel) {
  return model.source === 'project' ? model.name.split('/').at(-1) : model.name;
}
function sourceOf(model: ResultModel, t: Copy, draft = false) {
  if (model.source === 'studio') return 'Roblox Studio';
  const folder = model.id.slice('project:'.length).split('/').slice(0, -1).join('/');
  const base = t(draft ? 'draft' : 'project');
  return folder ? base + ' / ' + folder : base;
}

function ModelFolder({ models, selected, active, t, draft, choose }: {
  models: ResultModel[]; selected: string; active: boolean; t: Copy; draft: boolean; choose: (model: ResultModel) => void;
}) {
  const panelId = useId();
  const handle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const [open, setOpen] = useState<'hover' | 'pinned'>();
  const folders = new Map<string, ResultModel[]>();
  for (const model of models) {
    const folder = sourceOf(model, t, draft);
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push(model);
  }
  function close(focus = false) {
    window.clearTimeout(timer.current);
    setOpen(undefined);
    if (focus) handle.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!active) close();
    return () => window.clearTimeout(timer.current);
  }, [active]);
  useEffect(() => {
    if (!open) return;
    if (open === 'pinned') panel.current?.querySelector('button')?.focus({ preventScroll: true });
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(open === 'pinned');
    }
    function outside(event: Event) {
      const node = event.target as Node;
      if (!panel.current?.contains(node) && !handle.current?.contains(node)) close();
    }
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open]);

  return <div onPointerLeave={() => {
    window.clearTimeout(timer.current);
    if (open === 'hover' && !panel.current?.contains(document.activeElement)) close();
  }}>
    <button type="button" className="result-model-handle" ref={handle} aria-expanded={!!open}
      aria-controls={panelId} aria-label={t('models') + ' (' + models.length + ')'}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse' && !event.buttons && !open)
          timer.current = window.setTimeout(() => setOpen('hover'), 150);
      }}
      onClick={() => { window.clearTimeout(timer.current); setOpen('pinned'); }}>
      <Folder size={17} /><span>{t('models')}</span><span>{models.length}</span>
    </button>
    <div ref={panel} id={panelId} className="result-model-folder" inert={!open} role="group" aria-label={t('models')}>
      <div className="result-model-folder-title">
        {t('models')}
        <button type="button" onClick={() => close(true)} aria-label={t('close')} title={t('close')}><X size={16} /></button>
      </div>
      <div className="result-model-list">
        {[...folders].map(([folder, items]) => <details key={folder} open>
          <summary title={folder}><ChevronRight size={13} /><Folder size={16} /><bdi>{folder}</bdi></summary>
          {items.map(item => <button type="button" className="result-model-item" key={item.id} title={item.name}
            aria-pressed={selected === item.id} onClick={() => { close(true); choose(item); }}>
            <Box size={15} /><bdi>{nameOf(item)}</bdi>
          </button>)}
        </details>)}
      </div>
    </div>
  </div>;
}

export function ResultModelViewer({ models, active, draft = false, opener = null, language = currentLanguage() }: Props) {
  const [selected, setSelected] = useState<string>();
  const model = models.find(m => m.id === selected) ?? models[0];
  if (!model) return null;
  return <Viewer draft={draft} opener={opener} models={models} active={active} language={language} model={model} select={setSelected} />;
}

function Viewer({ models, model, active, language, select, draft, opener }: Required<Props> & {
  model: ResultModel; select: (id: string) => void;
}) {
  const t = modelCopy(language);
  const [status, setStatus] = useState<Status>('loading');
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [info, setInfo] = useState(false);
  const viewer = useRef<HTMLDialogElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const axes = useRef<HTMLCanvasElement>(null);
  const blockDraft = draft && !!model.draftFile && model.data.kind === 'parts';
  // Block poses use the CFrame forward direction (-Z). Keep glTF and live selections unchanged.
  const { view, controls, canvas, events } = useResultModelCamera(active, model.id, retry, expanded, blockDraft ? Math.PI : 0);
  const scene = useRef<Scene | undefined>(undefined);
  const pending = useRef<Promise<void> | undefined>(undefined);
  const latestView = useRef(view);
  const ready = status === 'ready';
  const source = sourceOf(model, t, draft);
  const description = model.data.kind === 'parts' ? partCount(model.data.parts.length, language)
    : model.id.toLowerCase().endsWith('.gltf') ? 'glTF' : 'GLB';

  useLayoutEffect(() => {
    latestView.current = view;
    scene.current?.update(view);
  }, [view]);

  // Keep the WebGL context across model changes. Unmounting or leaving the tab
  // releases the scene. The selected model and the camera remain in React state.
  useEffect(() => {
    if (!active) { setExpanded(false); setInfo(false); return; }
    let disposed = false;
    const unavailable = () => { if (!disposed) setStatus('unavailable'); };
    pending.current = import('./result-model-scene').then(({ createModelScene }) => {
      if (!disposed) scene.current = createModelScene(canvas.current!, axes.current!, latestView.current, unavailable, undefined, blockDraft);
    }).catch(unavailable);
    return () => {
      disposed = true;
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [active, retry, blockDraft]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setStatus('loading');
    void pending.current?.then(async () => {
      if (cancelled) return;
      // Changing the selection after a failed initialization must not hide the retry action.
      if (!scene.current) { setStatus('unavailable'); return; }
      await scene.current.select(model.data);
      if (!cancelled) setStatus(current => current === 'loading' ? 'ready' : current);
    }).catch(() => { if (!cancelled) setStatus('failed'); });
    return () => { cancelled = true; };
  }, [model.id, model.revision, active, retry, blockDraft]);

  // Reveal the first frame of an explicitly opened draft, never a later pose or refresh.
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!active || !draft || !ready || opened.current) return;
    opened.current = true;
    const trigger = opener?.current;
    if (!trigger || trigger !== document.activeElement) return;
    viewer.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    // Pointer users can still scroll the page until they click the canvas.
    if (trigger.matches(':focus-visible')) canvas.current?.focus({ preventScroll: true });
  }, [active, draft, ready, opener]);

  // The dialog stays in place in normal mode. Promotion to the modal top layer
  // keeps the same canvas, traps focus and leaves the Electron window unchanged.
  useLayoutEffect(() => {
    if (!expanded || !active) return;
    const node = viewer.current!;
    node.close();
    node.showModal();
    canvas.current?.focus({ preventScroll: true });
    return () => {
      node.close();
      node.show();
      expand.current?.focus({ preventScroll: true });
    };
  }, [expanded, active]);

  return <dialog open className="result-model-viewer" hidden={!active} ref={viewer} aria-label={t('models')}
    aria-modal={expanded} onCancel={event => { event.stopPropagation(); event.preventDefault(); setExpanded(false); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || (!info && !expanded)) return;
      event.stopPropagation(); event.preventDefault();
      if (info) setInfo(false);
      else setExpanded(false);
    }}>
    <canvas key={retry} className="result-model-canvas" ref={canvas} hidden={!ready} tabIndex={0}
      aria-label={model.name} aria-description={t('controls')} {...events} onContextMenu={event => event.preventDefault()} />
    <canvas className="result-model-axes" ref={axes} width={124} height={124} hidden={!ready} aria-hidden="true" />
    <div className="result-model-meta">
      <bdi className="result-model-name" title={model.name}>{nameOf(model)}</bdi>
      <button type="button" className="result-model-source" aria-expanded={info} onClick={() => setInfo(!info)}
        onBlur={() => setInfo(false)} title={source + ' · ' + description}>
        <bdi>{source}</bdi> · {description} <CircleHelp size={14} />
      </button>
      {model.skipped > 0 && <span className="result-model-skipped">{t('skipped')} · {model.skipped}</span>}
      {ready && <span className="result-model-hint"><Mouse size={13} />{t('rotate')}</span>}
      {info && <span className="result-model-info">
        <bdi>{model.draftFile ?? (model.source === 'project' ? 'BranchloomPreview/' + model.id.slice('project:'.length) : source + ' / ' + model.name)}</bdi>
        <code>{model.revision.slice(0, 12)}</code>
        {t('controls')}
      </span>}
    </div>
    {!ready && <div className="result-model-status" role={status === 'loading' ? 'status' : 'alert'}>
      {t(status)}
      {status !== 'loading' && <button type="button" onClick={() => setRetry(n => n + 1)}>{t('retry')}</button>}
    </div>}
    <div className="result-model-zoom" hidden={!ready}>
      <button type="button" onClick={controls.zoomOut} disabled={view.zoom <= .42} aria-label={t('zoomOut')} title={t('zoomOut')}><Minus size={16} /></button>
      <span>{Math.round(view.zoom * 100)} %</span>
      <button type="button" onClick={controls.zoomIn} disabled={view.zoom >= 4} aria-label={t('zoomIn')} title={t('zoomIn')}><Plus size={16} /></button>
    </div>
    <div className="result-model-tools" hidden={!ready && !expanded}>
      <button type="button" onClick={controls.front} disabled={!ready} aria-label={t('front')} title={t('front') + ' (1)'}><Square size={16} /></button>
      <button type="button" onClick={controls.wire} disabled={!ready} aria-pressed={view.wire} aria-label={t('wire')} title={t('wire') + ' (W)'}><Cuboid size={16} /></button>
      <button type="button" onClick={controls.reset} disabled={!ready} aria-label={t('reset')} title={t('reset') + ' (0)'}><RotateCcw size={16} /></button>
      <span />
      <button type="button" ref={expand} className="result-model-expand" onClick={() => setExpanded(!expanded)}
        aria-label={t(expanded ? 'shrink' : 'expand')} title={t(expanded ? 'shrink' : 'expand')}>
        {expanded ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
    </div>
    <ModelFolder draft={draft} models={models} selected={model.id} active={active} t={t}
      choose={item => { select(item.id); if (ready && item.id === model.id) canvas.current?.focus({ preventScroll: true }); }} />
  </dialog>;
}
