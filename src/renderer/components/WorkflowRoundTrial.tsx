import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ResultTrialPage, ResultTrialView } from '../../shared/result-batch';
import type { WorkflowRoundResults } from '../../shared/workflow-round-results';
import type { LanguagePreference } from '../language';
import { trialText } from './trial-feedback-language';
import { workflowRoundLabels } from './workflow-round-language';

type Viewport = ResultTrialPage['viewport'];
type ImageFrame = Extract<ResultTrialView['frame'], { kind: 'image' }>;
type Preview = { page: string; viewport: Viewport; frame: 'loading' | 'error' | ImageFrame };

function localPage(name: string) {
  return typeof name === 'string' && name.length <= 1024 && /\.html?$/i.test(name) &&
    !/[:\\?#\p{Cc}]/u.test(name) && name.split('/').every(part => !!part && part !== '.' && part !== '..');
}

// Bound the raster before passing it to the browser. The local capture uses 1x scale.
function validImage(frame: ResultTrialView['frame'], viewport: Viewport): frame is ImageFrame {
  if (frame.kind !== 'image') return false;
  const { image, width, height } = frame;
  const prefix = 'data:image/png;base64,';
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > (viewport === 'mobile' ? 390 : 1280) || height > 2800 || typeof image !== 'string' ||
      !image.startsWith(prefix) || image.length > prefix.length + 5_600_000) return false;
  const data = image.slice(prefix.length);
  if (data.length % 4 || /[^A-Za-z0-9+/=]/.test(data)) return false;
  const png = atob(data);
  if (png.length < 57 || !png.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') ||
      !png.endsWith('\0\0\0\0IEND\xae\x42\x60\x82')) return false;
  const size = new DataView(Uint8Array.from(png.slice(16, 24), c => c.charCodeAt(0)).buffer);
  return size.getUint32(0) === width && size.getUint32(4) === height;
}

export function WorkflowRoundTrial({ report, language }: { report: WorkflowRoundResults; language: LanguagePreference }) {
  const { projectId, runId, id: activationId, trial } = report;
  const { id, pages } = trial ?? {};
  const t = workflowRoundLabels(language), label = trialText(language);
  const [view, setView] = useState<Preview>();
  const sequence = useRef(0), trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  useLayoutEffect(() => () => { sequence.current++; }, []);

  if (!activationId || typeof id !== 'string' || !id || !Array.isArray(pages) || !pages.length ||
      pages.length > 250 || !pages.every(localPage) || new Set(pages).size !== pages.length ||
      typeof window.studio.workflowRoundTrialPage !== 'function') return <p>{t('noImage')}</p>;

  const load = async (page: string, viewport: Viewport) => {
    if (!pages.includes(page) || (viewport !== 'desktop' && viewport !== 'mobile')) return;
    const token = ++sequence.current;
    setView({ page, viewport, frame: 'loading' });
    try {
      const result = await window.studio.workflowRoundTrialPage({ projectId, runId, activationId, id, page, viewport });
      if (token !== sequence.current) return;
      if (result.projectId === projectId && result.runId === runId && result.activationId === activationId &&
          result.id === id && result.page === page && result.viewport === viewport && validImage(result.frame, viewport)) {
        setView({ page, viewport, frame: result.frame });
        return;
      }
    } catch { /* Do not show local paths or details from a replaced copy. */ }
    if (token === sequence.current) setView({ page, viewport, frame: 'error' });
  };

  function close() {
    sequence.current++;
    setView(undefined);
    trigger.current?.focus();
  }

  return <div className="wf-round-trial" onKeyDown={event => {
    if (view && event.key === 'Escape') { event.stopPropagation(); close(); }
  }}>
    <div className="wf-plan-tools">
      <button type="button" className="text-button" ref={trigger} aria-expanded={!!view} aria-controls={panel}
        onClick={event => {
          if (view) return close();
          event.currentTarget.focus();
          void load(pages.includes('index.html') ? 'index.html' : pages[0]!, 'desktop');
        }}>
        {t(view ? 'hideImage' : 'showImage')}
      </button>
      {view && <>
        {pages.length > 1 && <label>{t('page')}<select value={view.page} onChange={event => void load(event.target.value, view.viewport)}>
          {pages.map(page => <option key={page}>{page}</option>)}
        </select></label>}
        <label>{t('width')}<select value={view.viewport} onChange={event => void load(view.page, event.target.value as Viewport)}>
          <option value="desktop">{label('desktop')}</option>
          <option value="mobile">{label('mobile')}</option>
        </select></label>
      </>}
    </div>
    <div id={panel} hidden={!view}>
      {view && (view.frame === 'loading' ? <p role="status">{t('loadingImage')}</p>
        : view.frame === 'error' ? <p role="alert">{t('imageError')}</p>
        : <>
          {(view.frame.clipped || view.frame.incomplete) && <p>{t('partialImage')}</p>}
          <div className="wf-round-image" role="region" aria-label={t('image')} tabIndex={0}>
            <img src={view.frame.image} width={view.frame.width} height={view.frame.height}
              alt={[t('image'), view.page, label(view.viewport)].join(' · ')}
              onError={() => setView(active => active === view ? { ...view, frame: 'error' } : active)} />
          </div>
        </>)}
    </div>
  </div>;
}
