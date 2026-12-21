import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Globe, ListChecks, Plug, X } from 'lucide-react';
import type { ModelRequest, ModelResults, StudioTarget } from '../../shared/result-models';
import type { ActivitySource } from './result-activity';
import { resultPreviewCopy } from './result-preview-copy';
import { ResultActivity } from './ResultActivity';
import './result-preview.css';
import { ResultSite } from './ResultSite';

const Viewer = lazy(() => import('./ResultModelViewer').then(m => ({ default: m.ResultModelViewer })));

type Props = React.ComponentProps<typeof ResultActivity> & {
  version: number; website: ReactNode; children: ReactNode; webHead?: string;
};

// Keep card worktree choices separate from both the project checkout and the attached Studio window.
function drafts({ projectId, remote, items, snapshot }: ActivitySource) {
  const sources = new Map<string, { title: string; draft: NonNullable<ModelRequest['draft']> }>();
  for (const item of items) {
    if (item.projectId !== projectId || item.superseded || item.canOpenCard === false || sources.has(item.cardId)) continue;
    if (remote ? item.source !== 'team' || !item.runId || !['finished','integrated'].includes(item.state)
      : item.source !== 'local' || !snapshot?.sessions?.some(s => s.id === item.sessionId && s.cardId === item.cardId && s.worktreePath)) continue;
    sources.set(item.cardId, { title: item.cardTitle, draft: { cardId: item.cardId, ...(remote && { runId: item.runId }) } });
  }
  return sources;
}

function useModels(props: Props, draft: ModelRequest['draft'], suggest?: string) {
  const { projectId, remote, version, items } = props;
  const [results, setResults] = useState<ModelResults>();
  const [suggested, setSuggested] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const scope = { projectId, ...(remote && { remote: { workspaceId: remote.workspaceId, projectId, expectedMemberId: remote.expectedMemberId } }) };
  const key = JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId, draft, suggest]);
  const running = items.some(item => item.projectId === projectId && !item.superseded && item.state === 'running');
  const event = items.filter(item => item.projectId === projectId && !item.superseded &&
    (!remote || item.source === 'team') && (!draft || item.cardId === draft.cardId))
    .slice(0, 12).map(item => [item.id, item.state, item.at].join('/')).join('|');

  async function read(studioId?: string | null) {
    if (!window.studio.resultModels) return;
    const token = ++request.current;
    setBusy(true);
    try {
      let current = await window.studio.resultModels({ ...scope, draft, studioId });
      let found: string | undefined;
      if (request.current !== token) return;
      // Only a confirmed local card with its own worktree is eligible for automatic preview.
      // Never replace a project model, explicit source, or attached Studio window with a draft.
      if (!remote && !draft && suggest && studioId === undefined && !current.studio &&
        !current.rejected && !current.models.length) {
        const candidate = await window.studio.resultModels({ projectId, draft: { cardId: suggest } }).catch(() => undefined);
        if (candidate?.models.length) { current = candidate; found = suggest; }
      }
      if (request.current !== token) return;
      setSuggested(found);
      setResults(previous => {
        if (!previous) return current;
        // A refresh while orbiting an unchanged model should never recreate its scene.
        const byId = new Map(previous.models.map(m => [m.id, m]));
        const models = current.models.map(m => byId.get(m.id)?.revision === m.revision ? byId.get(m.id)! : m);
        return { ...current, models: previous.models.length === models.length &&
          models.every((m, i) => previous.models[i] === m) ? previous.models : models };
      });
      setFailed(false);
    } catch {
      if (request.current === token) { setFailed(true); setResults(undefined); setSuggested(undefined); }
    } finally { if (request.current === token) setBusy(false); }
  }
  const last = useRef({ key, version, event });
  useEffect(() => {
    const changed = last.current.key !== key;
    const delayed = !changed && version === last.current.version && event !== last.current.event;
    last.current = { key, version, event };
    if (changed) { setResults(undefined); setFailed(false); }
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => void read(), 550);
    }
    if (delayed) schedule(); else void read();
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      request.current++;
      window.clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [key, version, event]);

  // Only watch during an observed run, while the result page is visible. No AI or idle Studio polling.
  useEffect(() => {
    if (!running || busy || failed) return;
    const timer = window.setInterval(() => { if (!document.hidden) void read(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [running, busy, failed, key]);

  return { scope, results, busy, failed, read, suggested };
}

export function ResultPreview(props: Props) {
  const { language, remote, snapshot, website, children } = props;
  const t = resultPreviewCopy(language);
  const [tab, setTab] = useState<'models' | 'web'>();
  const [card, setCard] = useState<string>();
  const [setup, setSetup] = useState(false);
  const [targets, setTargets] = useState<StudioTarget[]>();
  const [finding, setFinding] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const sources = drafts(props);
  const selected = card ? sources.get(card)?.draft : undefined;
  const recent = !remote && card === undefined ? props.items.find(item => item.source === 'local' &&
    item.projectId === props.projectId && !item.superseded && item.state === 'finished' && sources.has(item.cardId)) : undefined;
  const { scope, results, busy, failed, read, suggested } = useModels(props, selected, recent?.cardId);
  const draft = selected ?? (suggested ? sources.get(suggested)?.draft : undefined);
  const models = results?.models;
  const showModels = tab ? tab === 'models' : !!models?.length || !!results?.studio;
  const shared = !!remote || !!snapshot?.team;

  async function find() {
    setFinding(true);
    try { setTargets(await window.studio.resultStudioTargets(scope)); }
    catch { setTargets([]); }
    finally { setFinding(false); }
  }

  function showPreview(next: 'models' | 'web') {
    setTab(next);
    if (content.current) content.current.scrollTop = 0;
  }

  function showChecks() {
    const pane = content.current;
    const checks = details.current;
    if (!pane || !checks) return;
    // scrollIntoView can move the app shell as well as this pane, clipping the header.
    checks.focus({ preventScroll: true });
    pane.scrollTop = checks.offsetTop - 12;
  }

  return <>
    <div className="result-preview-bar">
      <div className="result-preview-switch" role="group" aria-label={t('title')}>
        <button type="button" aria-pressed={showModels} onClick={() => showPreview('models')}><Box size={17} />{t('models')}</button>
        <button type="button" aria-pressed={!showModels} onClick={() => showPreview('web')}><Globe size={17} />{t('web')}</button>
      </div>
      <div className="result-preview-tools">
        {showModels && sources.size > 0 && <select aria-label={t('source')} value={draft?.cardId ?? ''} onChange={e => {
          setSetup(false); setCard(e.target.value); showPreview('models');
        }}>
          <option value="">{t(remote ? 'team' : 'current')}</option>
          {[...sources].map(([id, entry]) => <option key={id} value={id}>{t('draft')} · {entry.title}</option>)}
        </select>}
        {showModels && !draft && !failed && <button type="button" aria-expanded={setup} onClick={() => { showPreview('models'); setSetup(!setup); }}>
          <Plug size={15} />{results?.studio ? 'Studio' : t('connect')}</button>}
        <button className="result-preview-checks" type="button" onClick={showChecks}><ListChecks size={16} />{t('checks')}</button>
      </div>
    </div>
    <div className="project-result-content" ref={content}>
      <div className="result-preview" aria-busy={busy}>
        <div hidden={!showModels} className="result-preview-stage">
          {failed && <p role="status">{t('denied')}</p>}
          {!failed && !draft && (setup || (!models?.length && !busy)) && <div className="result-preview-setup">
            <p>{t('files')} <code>BranchloomPreview/</code>. {shared && t('shared')}</p>
            <p>{t('hint')}</p>
            <div className="result-preview-choices">
              {results?.studio && <button type="button" disabled={busy} onClick={() => { setTargets(undefined); void read(null); }}>
                <bdi>{results.studio.file}</bdi> · {t('disconnect')}<X size={14} /></button>}
              <button type="button" disabled={finding || busy} onClick={() => void find()}>{finding ? t('loading') : t('search')}</button>
              {targets?.map(target => <button key={target.id} type="button" disabled={busy || finding}
                onClick={() => { setTargets(undefined); setSetup(false); void read(target.id); }}>
                <bdi>{target.file}</bdi></button>)}
            </div>
            {targets?.length === 0 && !finding && <p role="status">{t('missing')}</p>}
          </div>}
          {busy && !results && <p role="status">{t('loading')}</p>}
          {results?.issue && <p role="status">{t(results.issue)}</p>}
          {results?.noCheckout && <p role="status">{t('denied')}</p>}
          {results && (results.rejected > 0 || !!results.missingTextures || results.models.some(m => m.skipped > 0)) &&
            <p role="status">{t('partial')}</p>}
          {draft && results && !models?.length && <p role="status">{t('folder')}</p>}
          {!!models?.length && <Suspense fallback={<p role="status">{t('loading')}</p>}>
            <Viewer models={models} active={showModels} language={language} draft={!!draft} />
          </Suspense>}
        </div>
        <div className="result-website" hidden={showModels}>
          {props.webHead && !remote && typeof window.studio.resultWebsiteFrame === 'function' && (!busy || results) &&
            <ResultSite key={props.webHead} head={props.webHead} projectId={props.projectId}
              language={language} active={!showModels} />}
          {website}
        </div>
      </div>
      <ResultActivity {...props} />
      <div className="result-checks" tabIndex={-1} ref={details} aria-label={t('checks')} role="region">
        {children}
      </div>
    </div>
  </>;
}
