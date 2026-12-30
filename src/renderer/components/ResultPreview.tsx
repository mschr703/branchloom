import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useStudioExtension } from '../use-studio-extension';
import { Plug, X } from 'lucide-react';
import { studioPathNames, type ModelRequest, type ModelResults, type ModelScope, type StudioTarget } from '../../shared/result-models';
import type { TeamHistory } from '../team-changelog';
import { resultActivity, type ActivityRow } from './result-activity';
import { studioPathOffers, type StudioPathOffer } from './studio-path-offer';
import { ResultOverview, type ResultReviewProps } from './ResultOverview';
import { BatchVisit } from './BatchResults';
import { RepositoryReport } from './RepositoryReport';
import { resultPreviewCopy } from './result-preview-copy';
import { ResultActivity } from './ResultActivity';
import './result-preview.css';
import { ResultSite } from './ResultSite';
import { HostedProjectCheck, ProjectCheckButton } from './ProjectCheck';

const Viewer = lazy(() => import('./ResultModelViewer').then(m => ({ default: m.ResultModelViewer })));

type Props = React.ComponentProps<typeof ResultActivity> & ResultReviewProps & {
  version: number; website: ReactNode; children: ReactNode; webHead?: string; teamHistory?: TeamHistory; canCheckTeam?: boolean;
};

// Keep card worktree choices separate from both the project checkout and the attached Studio window.
function drafts(history: ActivityRow[], remote: Props['remote']) {
  const sources = new Map<string, { title: string; draft: NonNullable<ModelRequest['draft']> }>();
  for (const { item, draft } of history) {
    if (item.superseded || item.canOpenCard === false || sources.has(item.cardId)) continue;
    if (remote ? item.source !== 'team' || !item.runId || !['finished','integrated'].includes(item.state)
      : item.source !== 'local' || !draft) continue;
    sources.set(item.cardId, { title: item.cardTitle, draft: { cardId: item.cardId, ...(remote && { runId: item.runId }) } });
  }
  return sources;
}

const tabs = ['cards', 'project', 'models', 'agents', 'checks'] as const;
type Tab = typeof tabs[number];
const modelFile = /\.(?:gltf|glb|rbxmx?|rbxlx?)$/iu;

function useModels(props: Props, draft: ModelRequest['draft'], suggest?: string) {
  const { projectId, remote, version, items } = props;
  const [results, setResults] = useState<ModelResults>();
  const [suggested, setSuggested] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const pending = useRef<Pick<ModelRequest, 'studioId' | 'studioPath' | 'studioCardId'> | undefined>(undefined);
  const scope = { projectId, ...(remote && { remote: { workspaceId: remote.workspaceId, projectId, expectedMemberId: remote.expectedMemberId } }) };
  const key = JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId, draft, suggest]);
  const running = items.some(item => item.projectId === projectId && !item.superseded && item.state === 'running');
  const event = items.filter(item => item.projectId === projectId && !item.superseded &&
    (!remote || item.source === 'team') && (!draft || item.cardId === draft.cardId))
    .slice(0, 12).map(item => [item.id, item.state, item.at].join('/')).join('|');

  async function read(studioId?: string | null, studioPath?: string, studioCardId?: string) {
    if (!window.studio.resultModels) return;
    const token = ++request.current;
    setBusy(true);
    try {
      let current = await window.studio.resultModels({ ...scope, draft, studioId, studioPath, studioCardId });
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
    const approval = pending.current;
    pending.current = undefined;
    if (approval && !draft && !suggest) void read(approval.studioId, approval.studioPath, approval.studioCardId);
    else if (delayed) schedule(); else void read();
    const reset = (change: Event) => {
      if (change instanceof CustomEvent && change.detail != null && change.detail !== 'studio-models') return;
      setResults(undefined);
      void read();
    };
    window.addEventListener('branchloom:extensions-changed', reset);
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      request.current++;
      window.clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      window.removeEventListener('branchloom:extensions-changed', reset);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [key, version, event]);

  // Only watch during an observed run, while the result page is visible. No AI or idle Studio polling.
  useEffect(() => {
    if (!running || busy || failed) return;
    const timer = window.setInterval(() => { if (!document.hidden) void read(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [running, busy, failed, key]);

  function connect(studioId: string, studioPath: string, studioCardId?: string) {
    // The user explicitly switches from a worktree to Studio. Consume the
    // approval once, when the project source replaces the draft in this view.
    if (draft || suggest) pending.current = { studioId, studioPath, studioCardId };
    else void read(studioId, studioPath, studioCardId);
  }
  return { scope, results, busy, failed, read, suggested, connect };
}

// Store only the editable object path in this device profile. A linked local
// board without a confirmed member must never fall back to a personal key.
function useStudioPath(scope: ModelScope, enabled: boolean) {
  const { projectId, remote } = scope;
  const key = enabled && (!remote || remote.workspaceId && remote.expectedMemberId)
    ? 'branchloom:studio-path:v1:' + JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId]) : undefined;
  const [revision, refresh] = useState(0);
  const [error, setError] = useState<string>();
  const saved = useMemo(() => {
    if (!key) return;
    try {
      const path = localStorage.getItem(key);
      return path && studioPathNames(path) ? path : undefined;
    } catch { return; }
  }, [key, revision]);

  function save(path?: string) {
    if (!key || (path !== undefined && !studioPathNames(path))) return false;
    try {
      if (path === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, path);
      refresh(value => value + 1);
      setError(undefined);
      return true;
    } catch { setError(key); return false; }
  }
  return { key, saved, save, failed: !!key && error === key };
}

function StudioPicker({ t, cards, offers, scope, busy, initial, memory, choose }: {
  t: ReturnType<typeof resultPreviewCopy>; cards: { id: string; title: string }[];
  offers: StudioPathOffer[]; memory?: ReturnType<typeof useStudioPath>;
  scope: ReturnType<typeof useModels>['scope']; busy: boolean; initial: ModelResults['studio'];
  choose: (target: StudioTarget, objectPath: string, cardId?: string) => void;
}) {
  const [path, setPath] = useState(initial?.objectPath ?? memory?.saved ?? '');
  const [cardId, setCardId] = useState(initial?.cardId ?? '');
  const [picked, setPicked] = useState<StudioPathOffer>();
  const [targets, setTargets] = useState<StudioTarget[] | null>();
  const [target, setTarget] = useState<StudioTarget>();
  const [finding, setFinding] = useState(false);
  const valid = !!studioPathNames(path);
  const allowed = (!cardId || cards.some(card => card.id === cardId)) && (!picked || offers.some(row =>
    row.sessionId === picked.sessionId && row.cardId === picked.cardId && row.path === picked.path));

  async function find() {
    setFinding(true);
    setTarget(undefined);
    setTargets(undefined);
    try { setTargets(await window.studio.resultStudioTargets(scope)); }
    catch { setTargets(null); }
    finally { setFinding(false); }
  }

  return <div className="result-preview-setup">
    <p>{t('hint')}</p>
    {memory?.saved && <div className="result-preview-tools result-studio-saved">
      {t('savedPath')} <code><bdi>{memory.saved}</bdi></code>
      <button type="button" disabled={busy || finding} onClick={() => {
        if (memory.save() && !initial && !picked && path === memory.saved) { setPath(''); setTarget(undefined); }
      }}>{t('forgetPath')}</button>
    </div>}
    {offers.length > 0 && <div className="result-studio-offers">
      <span>{t('fromReport')}</span>
      {offers.map(offer => <button key={offer.sessionId} type="button" className="text-button"
        disabled={busy || finding} onClick={() => {
          setPath(offer.path); setCardId(offer.cardId); setPicked(offer); setTarget(undefined);
        }}><bdi>{cards.find(card => card.id === offer.cardId)?.title}</bdi>
        <code><bdi>{offer.path}</bdi></code></button>)}
    </div>}
    <div className="result-preview-choices">
      <label>{t('path')}
        <input value={path} placeholder="Workspace/Shop/Counter" autoComplete="off" spellCheck={false}
          aria-invalid={!!path && !valid} maxLength={512} onChange={event => {
            setPath(event.currentTarget.value); setPicked(undefined); setTarget(undefined);
          }} />
      </label>
      {cards.length > 0 && <label>{t('card')}
        <select value={cardId} onChange={event => {
          setCardId(event.currentTarget.value); setPicked(undefined); setTarget(undefined);
        }}>
          <option value="">{t('unlinked')}</option>
          {cards.map(card => <option value={card.id} key={card.id}>{card.title}</option>)}
        </select>
      </label>}
      <button type="button" disabled={finding || busy} onClick={() => void find()}>{finding ? t('loading') : t('search')}</button>
      {targets?.map(row => <button key={row.id} type="button" disabled={busy || finding || !valid || !allowed}
        aria-pressed={target?.id === row.id} onClick={() => setTarget(row)}><bdi>{row.file}</bdi></button>)}
    </div>
    {target && allowed && valid && <div className="result-preview-tools result-studio-approval">
      <bdi>{target.file}</bdi><code><bdi>{path}</bdi></code>
      <button type="button" disabled={busy || finding} onClick={() => choose(target, path, cardId || undefined)}>
        {t('approve')}</button>
    </div>}
    {!!path && !valid && <p role="status">{t('pathError')}</p>}
    {(targets === null || !allowed) && <p role="status">{t('refused')}</p>}
    {targets?.length === 0 && <p role="status">{t('missing')}</p>}
  </div>;
}

export function ResultPreview(input: Props) {
  const { language, remote, snapshot, website, children, teamHistory, projectId } = input;
  const t = resultPreviewCopy(language);
  const enabled = useStudioExtension();
  const [card, setCard] = useState<string>();
  const [setup, setSetup] = useState(false);
  const [picked, setPicked] = useState<Tab>(!remote && snapshot && !snapshot.team && input.start?.tab === 'project' ? 'project' : 'cards');
  const [batchVisit, setBatchVisit] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const id = useId();
  const cards = remote ? teamHistory?.resultCards ?? [] :
    snapshot?.cards.filter(card => card.projectId === projectId && !card.archivedAt) ?? [];
  const visible = new Set(cards.map(row => row.id));
  const props = remote ? { ...input, items: input.items.filter(item => item.source === 'team' && visible.has(item.cardId)) } : input;
  const history = resultActivity(props).history;
  const sources = drafts(history, remote);
  const selected = card ? sources.get(card)?.draft : undefined;
  // A finished workflow links to the project as adopted. A later card draft
  // is still available explicitly, but it does not stand in for that project.
  const recent = !remote && input.start?.tab !== 'project' && card === undefined ? props.items.find(item => item.source === 'local' &&
    item.projectId === projectId && !item.superseded && item.state === 'finished' && sources.has(item.cardId)) : undefined;
  const { scope, results, busy, failed, read, suggested, connect } = useModels(props, selected, recent?.cardId);
  const memory = useStudioPath(scope, enabled && (!!remote || !snapshot?.team));
  const draft = selected ?? (suggested ? sources.get(suggested)?.draft : undefined);
  const offers = enabled ? studioPathOffers(props, history, draft?.cardId) : [];
  const canConnect = enabled && (!draft || offers.length > 0);
  const linked = cards.find(row => row.id === results?.studio?.cardId);
  const studio = enabled && (!results?.studio?.cardId || linked) ? results?.studio : undefined;
  const models = studio ? results?.models : results?.models.filter(model => model.source !== 'studio');
  const hasModels = !!models?.length;
  const partial = !!results?.rejected || !!results?.missingTextures || models?.some(model => model.skipped > 0);
  const showStage = hasModels || partial || !!draft || !!studio || failed || results?.noCheckout;
  // A project without any model keeps this page out of its way.
  const models3d = enabled || hasModels || partial || !!studio || !!selected || history.some(row => row.files?.some(file => modelFile.test(file)));
  const running = props.items.filter(item => item.projectId === projectId && !item.superseded && item.state === 'running').length;
  const names: Record<Tab, string> = { cards: t('cards'), project: t('project'), models: t('models'), agents: t('agents'), checks: t('checks') };
  const offered = tabs.filter(name => name !== 'models' || models3d);
  const tab = offered.includes(picked) ? picked : 'cards';
  // Local and remote projects can have the same ID. Only a confirmed team read supplies the member.
  const checkScope = teamHistory?.scope;
  const canCheck = remote ? !!input.canCheckTeam && !!checkScope && !teamHistory?.codeLimit && checkScope.workspaceId === remote.workspaceId &&
    checkScope.projectId === projectId && checkScope.expectedMemberId === remote.expectedMemberId
    : snapshot?.project.id === projectId && !snapshot.team;

  function show(next: Tab) {
    setPicked(next);
    if (content.current) content.current.scrollTop = 0;
  }
  const openBatch = !remote && snapshot?.project.id === projectId && !snapshot.team &&
    typeof window.studio.resultBatchCandidates === 'function' && typeof window.studio.previewResultBatch === 'function' &&
    typeof window.studio.testResultBatch === 'function' && typeof window.studio.integrateResultBatch === 'function'
    ? () => { show('checks'); setBatchVisit(n => n + 1); } : undefined;
  function turn(event: KeyboardEvent<HTMLDivElement>) {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = offered[(offered.indexOf(tab) + by + offered.length) % offered.length]!;
    show(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-tab=${next}]`)?.focus();
  }
  // Pages stay mounted, so a preview, a filter or an open comparison survives a look at another one.
  const panel = (name: Tab) => ({ id: `${id}-${name}`, role: 'tabpanel', 'aria-labelledby': `${id}-${name}-tab`, hidden: tab !== name, className: 'result-panel', tabIndex: -1 });

  return <>
    <div className="result-preview-bar">
      <div className="result-preview-switch" role="tablist" aria-label={t('title')} onKeyDown={turn}>
        {offered.map(name => <button key={name} type="button" role="tab" id={`${id}-${name}-tab`} data-tab={name} aria-controls={`${id}-${name}`}
          aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} onClick={() => show(name)}>{names[name]}
          {name === 'agents' && running > 0 && <span>{t('running').replace('{0}', String(running))}</span>}</button>)}
      </div>
      {canCheck && typeof window.studio.projectCheck === 'function' && <ProjectCheckButton key={JSON.stringify([projectId, remote?.workspaceId, remote?.expectedMemberId])}
        projectId={projectId} remote={remote ? checkScope : undefined} language={language} onOpenCard={props.onOpenCard} />}
      {!remote && snapshot?.project.id === projectId && snapshot.team && typeof window.studio.projectCheck === 'function' &&
        <HostedProjectCheck key={snapshot.team.workspaceId} projectId={projectId} workspaceId={snapshot.team.workspaceId}
          language={language} onOpenCard={props.onOpenCard} />}
    </div>
    <div className="project-result-content" ref={content}>
      <div {...panel('cards')} data-panes><ResultOverview key={JSON.stringify([projectId, remote?.workspaceId])} {...props} onBatch={openBatch} /></div>
      <div {...panel('project')}>
        <div className="result-website">
          {website}
          {props.webHead && !remote && typeof window.studio.resultWebsiteFrame === 'function' &&
            <ResultSite key={props.webHead} head={props.webHead} projectId={projectId} language={language} active={tab === 'project'} />}
        </div>
        {!remote && !snapshot?.team && <RepositoryReport key={projectId} language={language} projectId={projectId} />}
      </div>
      {models3d && <div {...panel('models')}>
        <div className="result-preview-tools">
          {sources.size > 0 && <select aria-label={t('source')} value={draft?.cardId ?? ''} onChange={e => { setSetup(false); setCard(e.target.value); }}>
            <option value="">{t('source')} · {t(remote ? 'team' : 'current')}</option>
            {[...sources].map(([id, entry]) => <option key={id} value={id}>{t('draft')} · {entry.title}</option>)}
          </select>}
          {canConnect && <button type="button" className="result-studio-connect" aria-expanded={setup} onClick={() => setSetup(!setup)}>
            <Plug size={15} />{studio ? 'Studio' : t('connect')}</button>}
        </div>
        {canConnect && setup && <StudioPicker key={JSON.stringify([memory.key, draft?.cardId])} t={t} cards={cards} offers={offers}
          scope={scope} busy={busy} initial={studio} memory={draft ? undefined : memory} choose={(target, path, id) => {
            setSetup(false); setCard(''); connect(target.id, path, id);
          }} />}
        {studio && <div className="result-studio-binding result-preview-tools">
          <bdi>{studio.file}</bdi><code><bdi>{studio.objectPath}</bdi></code>
          {linked && <button type="button" onClick={() => props.onOpenCard(linked.id)}><bdi>{linked.title}</bdi></button>}
          {!setup && memory.key && (memory.saved === studio.objectPath
            ? <button type="button" onClick={() => memory.save()}>{t('forgetPath')}</button>
            : !results?.issue && models?.some(model => model.source === 'studio') &&
              <button type="button" disabled={busy} onClick={() => memory.save(studio.objectPath)}>
                {t(memory.saved ? 'replacePath' : 'savePath')}</button>)}
          <button className="result-studio-disconnect" type="button" onClick={() => { setSetup(false); void read(null); }}>
            {t('disconnect')}<X size={14} /></button>
        </div>}
        {memory.failed && (setup || studio) && <p role="alert">{t('savePathError')}</p>}
        <div className="result-preview" aria-busy={busy}>
          {showStage && <div className="result-preview-stage" role="region" aria-label={t('models')}>
            {failed && <p role="status">{t(enabled && !draft ? 'refused' : 'denied')}</p>}
            {studio && results?.issue && <p role="status">{t(results.issue)}</p>}
            {results?.noCheckout && !studio && <p role="status">{t('denied')}</p>}
            {partial && <p role="status">{t('partial')}</p>}
            {draft && results && !hasModels && <p role="status">{t('folder')}</p>}
            {hasModels && <Suspense fallback={<p role="status">{t('loading')}</p>}>
              <Viewer models={models!} active={tab === 'models'} language={language} draft={!!draft} />
            </Suspense>}
          </div>}
          {busy && (enabled || draft) && <p role="status">{t('loading')}</p>}
          {!showStage && !busy && !setup && <p>{t('noModels')}</p>}
        </div>
      </div>}
      <div {...panel('agents')}><ResultActivity {...props} /></div>
      <div {...panel('checks')}><div className="result-checks"><BatchVisit.Provider value={batchVisit}>{children}</BatchVisit.Provider></div></div>
    </div>
  </>;
}
