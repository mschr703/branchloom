import { lazy, Suspense, useId, useRef, useState, type ReactNode } from 'react';
import { Box, X } from 'lucide-react';
import { standaloneModel, type ModelScope, type ResultModel } from '../../shared/result-models';
import type { LanguagePreference } from '../language';
import { modelCopy } from './result-model-language';
import { resultReviewText } from './result-review-language';

const Viewer = lazy(() => import('./ResultModelViewer').then(m => ({ default: m.ResultModelViewer })));

/** A single snapshot on demand. A changed card, run, account or file list remounts this component. */
export function DraftModel({ scope, cardId, runId, files, language, canRevise, children }: {
  scope: ModelScope; cardId: string; runId: string; files: string[]; language: LanguagePreference; canRevise: boolean; children: ReactNode;
}) {
  const t = resultReviewText(language), copy = modelCopy(language);
  const [file, setFile] = useState(files[0]!);
  const [view, setView] = useState<ResultModel[] | 'loading' | 'failed'>();
  const request = useRef(0), button = useRef<HTMLButtonElement>(null), id = useId();
  const open = view === 'loading' || Array.isArray(view);

  function close() {
    request.current++;
    setView(undefined);
  }
  async function show() {
    const current = ++request.current;
    setView('loading');
    try {
      const result = await window.studio.resultModels({ ...scope, draft: { cardId, runId, file } });
      if (request.current !== current) return;
      if (result.rejected || !result.models.length || result.models.some(m => m.source !== 'project' || m.draftFile !== file)) {
        setView('failed');
      } else setView(result.models);
    } catch {
      if (request.current === current) setView('failed');
    }
  }

  return <section className="result-draft result-draft-model" onKeyDown={event => {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    button.current?.focus();
  }}>
    {files.length === 1 ? <bdi>{file}</bdi> :
      <select aria-label={t('draftModelFile')} value={file} onChange={event => { close(); setFile(event.target.value); }}>
        {files.map(name => <option key={name} value={name}>{name}</option>)}
      </select>}
    <p className="result-quiet">{Array.isArray(view) ? t('draftModelShown') : t('draftModelHint')}
      {Array.isArray(view) && view.length > 1 && ' ' + t('draftPoses')}</p>
    <div className="result-overview-actions">
      <button ref={button} type="button" className="secondary-button" aria-expanded={open} aria-controls={id}
        onClick={open ? close : show}>
        {open ? <X size={16} aria-hidden /> : <Box size={16} aria-hidden />}
        {t(open ? 'draftModelHide' : standaloneModel(file) ? 'draftModel' : 'draftModelCheck')}
      </button>
      {children}
    </div>
    <div id={id} hidden={!view}>
      {view === 'failed' && <p role="alert">{t('draftModelFailed')}{canRevise && ' ' + t('draftModelStill')}</p>}
      {view === 'loading' && <p role="status">{copy('loading')}</p>}
      {Array.isArray(view) && <Suspense fallback={<p role="status">{copy('loading')}</p>}>
        <Viewer models={view} active draft opener={button} language={language} />
      </Suspense>}
    </div>
  </section>;
}
