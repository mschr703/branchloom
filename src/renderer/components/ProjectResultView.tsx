import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, FolderOpen, GitCommitHorizontal, GitMerge, History, MessagesSquare, PanelsTopLeft, RefreshCw, X } from 'lucide-react';
import type { Card, ProjectQaCapture, ProjectSnapshot } from '../../shared/types';
import type { ProjectChangelog } from '../../shared/changelog';
import type { IntegrationItem } from '../../shared/integration-queue';
import type { CardDevEnvironment } from '../../shared/dev-environment';
import type { ProjectStaticPreview, ProjectStaticPreviewAvailability } from '../../shared/project-static-preview';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { MEMBER_RUN_STALE_AFTER_MS } from '../../shared/member-run-freshness';
import type { AgentFeedItem } from '../agent-feed-types';
import type { LanguagePreference } from '../language';
import { openCurrentCardPreview } from '../card-preview-open';
import { readTeamHistory, type TeamHistory } from '../team-changelog';
import { projectActivityText } from '../team-project-language';
import { readConfirmedProject } from './useTeamProjectRead';
import { projectResultCopy } from './project-result-copy';
import './project-result-view.css';
import { TeamJointResults } from './TeamJointResults';
import { LiveProject } from './LiveProject';
import { BatchResults } from './BatchResults';

interface Props {
  projectId: string;
  projectName: string;
  snapshot: ProjectSnapshot | null;
  remote?: TeamAgentScope;
  items: AgentFeedItem[];
  language: LanguagePreference;
  onClose: () => void;
  onOpenCard: (id: string) => void;
  onCheck?: (cardId: string, reportId: string) => void;
  onBrowser?: () => void;
  onChanges?: () => void;
  onFeed: () => void;
  onDesign?: () => void;
}

type Copy = ReturnType<typeof projectResultCopy>;
type ViewProps = Props & { t: Copy };

function Revision({ hash }: { hash: string }) {
  return <code title={hash}>{hash.slice(0, 12)}</code>;
}

function CardLink({ title, open }: { title: string; open?: () => void }) {
  return open ? <button className="project-result-link" type="button" onClick={open}>
    <bdi>{title}</bdi><ArrowUpRight size={14} aria-hidden="true" />
  </button> : <strong><bdi>{title}</bdi></strong>;
}

function Rows<T>({ values, t, children }: { values: T[]; t: Copy; children: (value: T) => ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <>
    <ul>{(expanded ? values : values.slice(0, 3)).map(children)}</ul>
    {values.length > 3 && <button className="text-button project-result-more" type="button" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? t.less : t.more + ' (' + (values.length - 3) + ')'}</button>}
  </>;
}

function Dialog({ props, refresh, busy, children, showLinks = true }: {
  props: ViewProps; refresh?: () => void; busy?: boolean; children: ReactNode; showLinks?: boolean;
}) {
  const { t, projectName, onClose, onFeed, onChanges, onDesign } = props;
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('h2')?.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="project-result-view" aria-modal="true" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 tabIndex={-1} id={title}><span>{t.title}</span><bdi title={projectName}>{projectName}</bdi></h2>
      {refresh && <button className="icon-button project-result-refresh" type="button" title={t.refresh}
        aria-label={t.refresh} disabled={busy} onClick={refresh}><RefreshCw size={16} aria-hidden="true" /></button>}
      <button className="icon-button project-result-close" type="button" aria-label={t.close} onClick={onClose}>
        <X size={19} aria-hidden="true" />
      </button>
    </header>
    <div className="project-result-content">{children}</div>
    {showLinks && <footer>
      {onChanges && <button type="button" className="text-button project-result-history" onClick={onChanges}>
        <History size={16} aria-hidden="true" />{t.history}</button>}
      {onDesign && <button type="button" className="text-button" onClick={onDesign}>
        <PanelsTopLeft size={16} aria-hidden="true" />{t.designs}</button>}
      <button type="button" className="text-button project-result-feed" onClick={onFeed}>
        <MessagesSquare size={16} aria-hidden="true" />{t.feed}</button>
    </footer>}
  </dialog>;
}

function TeamResults(props: ViewProps & { remote: TeamAgentScope }) {
  const { t, language, remote: { workspaceId, projectId, expectedMemberId }, onOpenCard } = props;
  const account = useRef(expectedMemberId);
  const [history, setHistory] = useState<(TeamHistory & {
    people?: Awaited<ReturnType<typeof window.studio.teamProjectMembers>>;
  }) | null>();
  const [version, setVersion] = useState(0);
  const reload = () => setVersion(v => v + 1);

  useEffect(() => {
    let generation = 0;
    let deadline: number;
    let pending = false;
    const clear = () => {
      generation++;
      pending = false;
      window.clearTimeout(deadline);
    };
    const expire = () => { clear(); setHistory(null); };
    async function read(retain = false) {
      if (!retain) { clear(); setHistory(undefined); }
      if (document.hidden || pending) return;
      pending = true;
      const request = ++generation;
      const start = Date.now();
      if (!retain) deadline = window.setTimeout(expire, MEMBER_RUN_STALE_AFTER_MS);
      try {
        const { data } = await readConfirmedProject({ workspaceId, projectId, expectedMemberId: account.current },
          async (scope, { project }) => {
            if (request !== generation || project.archived) throw Error();
            account.current = scope.expectedMemberId;
            // Even members with start rights need only shared records here. Setup would inspect a local checkout.
            const log = await readTeamHistory({ scope, canStartAgent: false }, 'changelog', projectActivityText[language]);
            if (!log.jointBoard || !window.studio.teamProjectMembers) return log;
            const people = await window.studio.teamProjectMembers(scope);
            return { ...log, people };
          });
        if (request !== generation) return;
        const age = Date.now() - start;
        if (document.hidden || age < 0 || age >= MEMBER_RUN_STALE_AFTER_MS) return expire();
        window.clearTimeout(deadline);
        deadline = window.setTimeout(expire, MEMBER_RUN_STALE_AFTER_MS - age);
        setHistory(data);
      } catch {
        if (request === generation) expire();
      } finally {
        if (request === generation) pending = false;
      }
    }
    const reset = () => { void read(); };
    reset();
    const timer = window.setInterval(() => { void read(true); }, 30_000);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('branchloom:team-base-changed', reset);
    window.addEventListener('focus', reset);
    window.addEventListener('offline', expire);
    window.addEventListener('online', reset);
    return () => {
      clear();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('branchloom:team-base-changed', reset);
      window.removeEventListener('focus', reset);
      window.removeEventListener('offline', expire);
      window.removeEventListener('online', reset);
    };
  }, [workspaceId, projectId, language, version]);

  return <Dialog props={props} refresh={reload} showLinks={!!history}>
    {expectedMemberId && <LiveProject projectId={projectId} language={language} remote={{ workspaceId, projectId, expectedMemberId }} />}
    {!history ? history === null ? <p role="alert">{t.denied}</p> : <p role="status">{t.loading}</p> : <>
      <section>
        <h3>{t.sharedProofs}</h3>
        <div className="project-result-source">
          {t.asOf} {t.longDate.format(Date.parse(history.observedAt))}
        </div>
        <p>{t.teamHint}</p>
        {history.jointBoard && history.people && <TeamJointResults board={history.jointBoard} members={history.people}
          workspaceId={workspaceId} projectId={projectId} memberId={history.scope.expectedMemberId} onCard={onOpenCard} />}
      </section>
      {[true, false].map(adoption => {
        const entries = history.entries.filter(entry => !!entry.revision === adoption);
        return entries.length > 0 && <section key={String(adoption)}>
          <h3>{adoption ? t.adopted : t.reports}</h3>
          <Rows values={entries} t={t}>{entry => <li key={entry.id}>
            <div>
              <strong>{adoption ? entry.source : entry.title}</strong>
              <div className="project-result-source"><Revision hash={entry.commit} />
                {!adoption && <span>{entry.source}</span>}{t.longDate.format(entry.at)}
              </div>
              <div className="project-result-links">{entry.links.map(link =>
                <CardLink key={link.cardId} title={link.title} open={() => onOpenCard(link.cardId)} />)}</div>
            </div>
          </li>}</Rows>
        </section>;
      })}
      {(history.basesMissing || history.reportsMissing || history.partial) && <p role="status">{t.partial}</p>}
      {!history.entries.length && !history.basesMissing && !history.reportsMissing && <p>{t.noGit}</p>}
    </>}
  </Dialog>;
}

type StaticState = { availability: ProjectStaticPreviewAvailability; receipt: ProjectStaticPreview | null };

async function readStatic(projectId: string): Promise<StaticState> {
  const [availability, receipt] = await Promise.all([
    window.studio.projectStaticPreviewAvailability(projectId), window.studio.projectStaticPreviewStatus(projectId),
  ]);
  if (receipt && receipt.projectId !== projectId) throw Error();
  return { availability, receipt };
}

// Probe only a bounded set of recent cards. The full card view owns starting a development server.
async function runningPreviews(projectId: string, snapshot: ProjectSnapshot, updates: AgentFeedItem[]) {
  const cards = snapshot.cards.filter(card => card.projectId === projectId && !card.archivedAt)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const visible = new Set(cards.map(card => card.id));
  const ids = new Set([...updates.map(item => item.cardId).filter(id => visible.has(id)), ...visible]);
  const runs = await Promise.all([...ids].slice(0, 12).map(async id => {
    const run = await window.studio.cardDevEnvironment(id).catch(() => null);
    return run?.managed && run.state === 'ready' && run.projectId === projectId && run.cardId === id ? run : null;
  }));
  return runs.filter((run): run is CardDevEnvironment => !!run);
}

// Match the card QA byte limit. Reject URLs, other formats and oversized rasters before decoding in an image.
function capturePng(value: string) {
  const prefix = 'data:image/png;base64,';
  if (!value.startsWith(prefix) || value.length > prefix.length + 1_333_336) return false;
  const bytes = atob(value.slice(prefix.length));
  if (bytes.length > 1_000_000 || !bytes.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') ||
      !bytes.endsWith('IEND\xae\x42\x60\x82')) return false;
  const size = new DataView(Uint8Array.from(bytes.slice(16, 24), c => c.charCodeAt(0)).buffer);
  const width = size.getUint32(0), height = size.getUint32(4);
  return width > 0 && height > 0 && width <= 4096 && height <= 4096;
}

function SavedCaptures({ projectId, cards, t, onCheck }: Pick<ViewProps, 'projectId' | 't' | 'onCheck'> & { cards: Map<string, Card> }) {
  const [images, setImages] = useState<Array<ProjectQaCapture & { png: string }>>([]);
  const [zoom, setZoom] = useState('');
  useEffect(() => {
    let active = true;
    async function read() {
      const { items } = await window.studio.listProjectQaCaptures(projectId);
      if (!active) return;
      const visible = items.filter(row => row.id && cards.has(row.cardId) && Number.isFinite(Date.parse(row.endedAt)));
      const loaded = await Promise.all(visible.slice(0, 3).map(async row => {
        try {
          const png = await window.studio.cardQaScreenshot({ cardId: row.cardId, reportId: row.id });
          if (active && capturePng(png)) return { ...row, png };
        } catch { /* Missing or malformed saved image. */ }
      }));
      if (active) setImages(loaded.filter(row => row !== undefined));
    }
    if (cards.size) void read().catch(() => {});
    return () => { active = false; };
  }, [projectId]);
  if (!images.length) return null;
  return <section>
    <h3>{t.captures}<span>{t.historical}</span></h3>
    <div className="project-result-captures">{images.map(({ id, cardId, png, endedAt }) => {
      const card = cards.get(cardId);
      if (!card || (zoom && zoom !== id)) return null;
      const time = t.longDate.format(Date.parse(endedAt));
      return <div key={id}>
        <button type="button" className="project-result-capture" aria-expanded={zoom === id}
          aria-label={[zoom ? t.shrink : t.enlarge, card.title, time].join(' · ')} onClick={() => setZoom(zoom ? '' : id)}>
          <img alt={card.title} src={png} onError={() => { setZoom(''); setImages(old => old.filter(row => row.id !== id)); }} />
          <bdi>{card.title}</bdi><time dateTime={endedAt}>{time}</time>
        </button>
        {onCheck && <button type="button" className="project-result-link project-result-check" onClick={() => onCheck(cardId, id)}>
          {t.check}<ArrowUpRight size={14} aria-hidden="true" /></button>}
      </div>;
    })}</div>
  </section>;
}

function LocalResults(props: ViewProps & { snapshot: ProjectSnapshot }) {
  const { t, projectId, snapshot, items, onOpenCard, onBrowser } = props;
  const [version, setVersion] = useState(0);
  const [folderError, setFolderError] = useState(false);
  const [preview, setPreview] = useState<StaticState | null>();
  const [history, setHistory] = useState<ProjectChangelog | null>();
  const [queue, setQueue] = useState<IntegrationItem[] | null>();
  const [runs, setRuns] = useState<CardDevEnvironment[]>([]);
  const [action, setAction] = useState<'prepare' | 'open' | 'stop' | 'draft' | null>(null);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const preparing = useRef(false);
  const cards = new Map(snapshot.cards.filter(card => card.projectId === projectId && !card.archivedAt).map(card => [card.id, card]));
  const updates = items.filter(item => item.source === 'local' && item.projectId === projectId &&
    !item.superseded && item.canOpenCard !== false && cards.has(item.cardId))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  useEffect(() => {
    let alive = true;
    setError(false); setHistory(undefined); setPreview(undefined); setQueue(undefined); setRuns([]);
    void readStatic(projectId).then(data => { if (alive) setPreview(data); })
      .catch(() => { if (alive) setPreview(null); });
    void window.studio.projectChangelog({ projectId, scope: 'head', period: 'week' })
      .then(data => { if (alive) setHistory(data.projectId === projectId ? data : null); })
      .catch(() => { if (alive) setHistory(null); });
    void window.studio.integrationQueue(projectId)
      .then(data => { if (alive) setQueue(data.filter(item => item.projectId === projectId)); })
      .catch(() => { if (alive) setQueue(null); });
    if (onBrowser) void runningPreviews(projectId, snapshot, updates)
      .then(data => { if (alive) setRuns(data); }).catch(() => { /* Other sources remain usable. */ });
    return () => {
      alive = false;
      generation.current++;
      if (preparing.current) void window.studio.stopProjectStaticPreview(projectId).catch(() => {});
    };
  }, [projectId, version]);

  const head = preview?.availability.head ?? history?.head;
  const commit = history?.commits.find(value => value.hash === head);
  const receipt = preview?.receipt;
  const live = receipt?.state === 'live';
  const stale = (live && receipt.head !== head) || (history && preview?.availability.head && head !== history.head);
  const available = preview?.availability.available && head && !stale;

  useEffect(() => {
    if (!live || action) return;
    let active = true;
    let pending = false;
    const check = async () => {
      if (pending || document.hidden) return;
      pending = true;
      const current = await readStatic(projectId).catch(() => null);
      if (active) setPreview(current);
      pending = false;
    };
    const timer = window.setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [live, action, projectId, version]);

  async function openStatic() {
    if (action || !preview || !available) return;
    const request = ++generation.current;
    setError(false);
    preparing.current = !live;
    setAction(live ? 'open' : 'prepare');
    try {
      const current = live ? await window.studio.projectStaticPreviewStatus(projectId)
        : await window.studio.startProjectStaticPreview(projectId);
      if (request !== generation.current) return;
      preparing.current = false;
      if (current?.state !== 'live' || current.projectId !== projectId || current.head !== head ||
          (live && receipt.id !== current.id)) throw Error();
      setPreview({ availability: preview.availability, receipt: current });
      setAction('open');
      await window.studio.openProjectStaticPreview(projectId);
    } catch {
      if (request !== generation.current) return;
      setError(true);
      const next = await readStatic(projectId).catch(() => null);
      if (request === generation.current) setPreview(next);
    } finally {
      if (request === generation.current) { preparing.current = false; setAction(null); }
    }
  }

  async function stopStatic() {
    const request = ++generation.current;
    preparing.current = false;
    setError(false); setAction('stop');
    try {
      const stopped = await window.studio.stopProjectStaticPreview(projectId);
      if (preview && request === generation.current) setPreview({ ...preview, receipt: stopped });
    } catch {
      if (request === generation.current) setError(true);
    } finally {
      if (request === generation.current) setAction(null);
    }
  }

  async function openDraft(run: CardDevEnvironment) {
    if (!onBrowser || action) return;
    const request = ++generation.current;
    setError(false); setAction('draft');
    try {
      await openCurrentCardPreview({
        verifyCardDevEnvironment: async input => {
          const current = await window.studio.verifyCardDevEnvironment(input);
          if (current.projectId !== projectId || current.url !== run.url ||
              current.url !== 'http://127.0.0.1:' + current.port + '/') throw Error();
          return current;
        },
        browserNewTab: () => {
          if (request !== generation.current) throw Error();
          return window.studio.browserNewTab();
        },
        browserNavigate: url => {
          if (request !== generation.current) throw Error();
          return window.studio.browserNavigate(url);
        },
      }, run.cardId, run);
      if (request === generation.current) onBrowser();
    } catch {
      if (request !== generation.current) return;
      setError(true);
      setRuns(old => old.filter(item => item.id !== run.id));
    } finally {
      if (request === generation.current) setAction(null);
    }
  }

  const pending = new Map(queue?.filter(item => item.state !== 'integrated' && cards.has(item.cardId))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).map(item => [item.cardId, item]));
  const newest = new Map(updates.slice().reverse().map(item => [item.cardId, item]));
  const separate = new Set([...runs.map(run => run.cardId), ...pending.keys(), ...updates.filter(item => {
    const receipt = history?.integrationReceipts.find(row => row.cardId === item.cardId);
    return item.sessionId && newest.get(item.cardId) === item && item.state !== 'integrated' &&
      (!receipt || Date.parse(receipt.integratedAt) < Date.parse(item.at));
  }).map(item => item.cardId)]);

  return <Dialog props={props} refresh={() => setVersion(v => v + 1)} busy={!!action}>
    <section>
      {preview === undefined ? <p role="status">{t.loading}</p> : <>
        <h3>{commit ? <bdi>{commit.subject}</bdi> : head ? t.local : t.noHead}</h3>
        {head && <div className="project-result-source">
          <GitCommitHorizontal size={17} aria-hidden="true" />Git HEAD <Revision hash={head} />
          {commit && <time dateTime={commit.committedAt}>{t.longDate.format(Date.parse(commit.committedAt))}</time>}
        </div>}
        {stale ? <p role="alert">{t.stale}</p> : preview ? <p>{available ? t.staticHint : t.fallback}</p>
          : <p role="alert">{t.previewError}</p>}
        {(available || live || typeof window.studio.openResultDirectory === 'function') && <div className="project-result-actions">
          {available && <button className="primary-button project-result-static" type="button" disabled={!!action}
            onClick={() => void openStatic()}><PanelsTopLeft size={16} aria-hidden="true" />{t.staticOpen}</button>}
          {typeof window.studio.openResultDirectory === 'function' && <button className="text-button project-result-directory" type="button"
            onClick={() => {
              setFolderError(false);
              void window.studio.openResultDirectory(projectId).catch(() => setFolderError(true));
            }}><FolderOpen size={16} aria-hidden />{t.folder}</button>}
          {action === 'prepare' && <span role="status">{t.preparing}</span>}
          {live && !stale && <span role="status">{t.active}</span>}
          {(live || action === 'prepare') && <button className="text-button project-result-stop" type="button"
            disabled={!!action && action !== 'prepare'} onClick={() => void stopStatic()}>
            {action === 'prepare' ? t.cancel : t.stop}
          </button>}
        </div>}
      </>}
      {folderError && <p role="alert">{t.folderError}</p>}
      {error && preview && !stale && <p role="alert">{t.previewError}</p>}
    </section>
    <LiveProject projectId={projectId} language={props.language}
      source={live && !stale ? { kind: 'window', id: receipt.id, commit: receipt.head } : undefined} />
    {!snapshot.team && <BatchResults projectId={projectId} language={props.language} version={version}
      onIntegrated={() => setVersion(v => v + 1)} />}
    <SavedCaptures key={JSON.stringify([version, ...cards.keys()])} projectId={projectId} cards={cards} t={t} onCheck={props.onCheck} />
    <section>
      <h3>{t.integrations}<span>{t.week}</span></h3>
      {history === undefined ? <p role="status">{t.reading}</p> : !history ? <p role="alert">{t.unavailable}</p>
        : !history.integrationReceipts.length ? <p>{t.none}</p>
        : <Rows values={history.integrationReceipts} t={t}>{row => {
          const status = !head || stale || !row.integratedHead ? 'unverified' : row.headPresence;
          return <li key={row.cardId}>
            <GitMerge className="project-result-mark" size={16} aria-hidden="true" data-state={status} />
            <div>
              <CardLink title={row.cardTitle} open={cards.has(row.cardId) ? () => onOpenCard(row.cardId) : undefined} />
              <div className="project-result-source">
                <span>{t[status]}</span><bdi>{row.targetBranch}</bdi>
                {row.integratedHead && <Revision hash={row.integratedHead} />}
                <time dateTime={row.integratedAt}>{t.longDate.format(Date.parse(row.integratedAt))}</time>
              </div>
            </div>
          </li>;
        }}</Rows>}
      {(queue === null || history && history.integrationTotal > history.integrationReceipts.length) && <p role="status">{t.partial}</p>}
    </section>
    {separate.size > 0 && <section>
      <h3>{t.drafts}</h3>
      <p>{t.separate}</p>
      <Rows values={[...separate]} t={t}>{id => {
        const card = cards.get(id);
        if (!card) return null;
        const item = pending.get(id);
        const run = runs.find(entry => entry.cardId === id);
        const update = newest.get(id);
        return <li key={id}>
          <div>
            <CardLink title={card.title} open={() => onOpenCard(id)} />
            <div className="project-result-source">
              {run && <span>{t.worktree} · <bdi>{run.branch}</bdi></span>}
              {item && item.state !== 'integrated' ? <><span>{t[item.state]}</span><Revision hash={item.sourceHead} /></>
                : !run && update && <>
                  <span><bdi>{update.agentName}</bdi> · {update.label}</span>
                  {update.commit && <span>{t.afterRun} <Revision hash={update.commit} /></span>}
                  {update.checks && <span>{update.checks}</span>}
                </>}
            </div>
          </div>
          {run && onBrowser && <button type="button" className="secondary-button project-result-draft"
            disabled={!!action} onClick={() => void openDraft(run)}>{t.draftOpen}<ArrowUpRight size={14} aria-hidden="true" /></button>}
        </li>;
      }}</Rows>
    </section>}
  </Dialog>;
}

export function ProjectResultView(props: Props) {
  const { projectId, snapshot, remote } = props;
  const t = projectResultCopy(props.language);
  if (remote?.projectId === projectId) return <TeamResults {...props} remote={remote} t={t}
    key={JSON.stringify([remote.workspaceId, projectId, remote.expectedMemberId])} />;
  if (!remote && snapshot?.project.id === projectId) return <LocalResults key={projectId} {...props} snapshot={snapshot} t={t} />;
  return <Dialog props={{ ...props, t }} showLinks={false}><p role="alert">{t.denied}</p></Dialog>;
}
