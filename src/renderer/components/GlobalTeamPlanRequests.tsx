import { useUiLanguage } from '../ui-language';
import { useDecisionPart } from './DecisionParts';
import { decisionCopy } from './decision-language';
import { languageLocale } from '../language';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { TeamPlanBundleRequest, TeamPlanRequest } from '../../shared/team-whiteboard';

const MAX_WORKSPACES = 12;
const MAX_PROJECTS = 40;
const MAX_ROWS = 100;
const CONCURRENCY = 3;

type Row = { workspaceId: string; projectId: string; projectName: string; request: TeamPlanRequest; kind: 'single' }
  | { workspaceId: string; projectId: string; projectName: string; request: TeamPlanBundleRequest; kind: 'bundle' };
type Result = { rows: Row[]; workspaceOmissions: number; projectOmissions: number; rowLimit: boolean; timedOut: boolean };

async function boundedMap<T>(items: T[], task: (item: T) => Promise<void>, signal: AbortSignal): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (!signal.aborted) {
      const index = next++;
      if (index >= items.length) return;
      await task(items[index]!);
    }
  }));
}

async function loadTeamRequests(deadlineMs: number): Promise<{ result: Result | null; drained: Promise<void> }> {
  const controller = new AbortController();
  const signal = controller.signal;
  const rows: Row[] = [];
  const finishedWorkspaces = new Set<string>();
  let connectionsLoaded = false;
  let selectedCount = 0;
  let workspaceOmissions = 0;
  let projectOmissions = 0;
  let projectCount = 0;
  const scan = (async () => {
    const connections = await window.studio.teamConnections();
    if (signal.aborted) return;
    connectionsLoaded = true;
    const unique = [...new Map(connections.map((item) => [item.workspaceId, item])).values()];
    const selected = unique.slice(0, MAX_WORKSPACES);
    selectedCount = selected.length;
    workspaceOmissions = unique.length - selected.length;
    await boundedMap(selected, async (connection) => {
      try {
        const workspace = await window.studio.teamWorkspace(connection.workspaceId);
        if (signal.aborted) return;
        for (const project of workspace.projects) {
          if (signal.aborted) return;
          if (!project.canAcceptPlan) continue;
          if (projectCount >= MAX_PROJECTS) { projectOmissions += 1; continue; }
          projectCount += 1;
          const [singles, bundles] = await Promise.allSettled([
            Promise.resolve().then(() => window.studio.listTeamPlanRequests({ workspaceId: connection.workspaceId, projectId: project.id })),
            Promise.resolve().then(() => window.studio.listTeamPlanBundles({ workspaceId: connection.workspaceId, projectId: project.id })),
          ]);
          if (signal.aborted) return;
          if (singles.status === 'fulfilled') {
            if (singles.value.length === 100) projectOmissions += 1; // Each coordinator page is capped at 100.
            rows.push(...singles.value.filter((request) => request.status === 'pending' && request.projectId === project.id)
              .map((request): Row => ({ workspaceId: connection.workspaceId, projectId: project.id, projectName: project.name, request, kind: 'single' })));
          } else projectOmissions += 1;
          if (bundles.status === 'fulfilled') {
            if (bundles.value.length === 100) projectOmissions += 1;
            rows.push(...bundles.value.filter((request) => request.status === 'pending' && request.projectId === project.id)
              .map((request): Row => ({ workspaceId: connection.workspaceId, projectId: project.id, projectName: project.name, request, kind: 'bundle' })));
          } else projectOmissions += 1;
        }
        finishedWorkspaces.add(connection.workspaceId);
      } catch { if (!signal.aborted) { workspaceOmissions += 1; finishedWorkspaces.add(connection.workspaceId); } }
    }, signal);
  })();
  const drained = scan.then(() => undefined, () => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    timedOut = await Promise.race([scan.then(() => false), new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), deadlineMs);
    })]);
  } finally { if (timer) clearTimeout(timer); }
  if (timedOut) controller.abort();
  if (connectionsLoaded && selectedCount === 0 && !timedOut) return { result: null, drained };
  const distinct = [...new Map(rows.map((row) => [`${row.workspaceId}:${row.projectId}:${row.kind}:${row.request.id}`, row])).values()];
  distinct.sort((left, right) => right.request.createdAt.localeCompare(left.request.createdAt) ||
    left.workspaceId.localeCompare(right.workspaceId) || left.projectId.localeCompare(right.projectId));
  return { result: { rows: distinct.slice(0, MAX_ROWS), workspaceOmissions: workspaceOmissions + selectedCount - finishedWorkspaces.size,
    projectOmissions, rowLimit: distinct.length > MAX_ROWS, timedOut }, drained };
}

/** Read-only team decisions from authenticated coordinators; local inbox state stays separate. */
export function GlobalTeamPlanRequests({ query, onOpen, scanDeadlineMs = 12_000, maxDrainWaitMs = 16_000 }: { query: string;
  onOpen: (target: { workspaceId: string; projectId: string; requestId: string }) => void;
  scanDeadlineMs?: number; maxDrainWaitMs?: number }) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const running = useRef(false);
  const rerun = useRef(false);
  const active = useRef(false);

  async function refresh(priority = false) {
    if (running.current) {
      // Keep the completed partial scan visible while waiting for in-flight IPC to drain,
      // but make its actions unavailable until access is checked by the queued scan.
      if (priority) { rerun.current = true; generation.current += 1; setLoading(true); }
      return;
    }
    running.current = true;
    const current = ++generation.current;
    // A saved request must not remain actionable while its coordinator or rights are being rechecked.
    setResult(null); setLoading(true); setError('');
    let drained = Promise.resolve();
    try {
      const loaded = await loadTeamRequests(scanDeadlineMs);
      drained = loaded.drained;
      if (generation.current === current) { setResult(loaded.result); setLoading(false); }
    } catch {
      if (generation.current === current) setError(t.failedTeam);
    } finally {
      // Real coordinator reads have a 15-second timeout. This second bound also keeps
      // a defective IPC promise from holding the refresh gate forever.
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([drained, new Promise<void>((resolve) => { drainTimer = setTimeout(resolve, maxDrainWaitMs); })]);
      } finally { if (drainTimer) clearTimeout(drainTimer); }
      if (generation.current === current) setLoading(false);
      running.current = false;
      const again = rerun.current && active.current && !document.hidden;
      rerun.current = false;
      if (again) void refresh();
    }
  }

  useEffect(() => {
    active.current = true;
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    const onVisibility = () => { if (document.hidden) { generation.current += 1; setResult(null); setLoading(true); }
      else void refresh(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active.current = false; generation.current += 1; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  const normalized = query.trim().toLocaleLowerCase();
  const rows = result?.rows.filter((row) => `${row.projectName} ${row.workspaceId} ${row.kind === 'single' ? `${row.request.title} ${row.request.description}` : `${row.request.preview.source.title} ${row.request.preview.target.title}`} ${row.request.requesterName}`
    .toLocaleLowerCase().includes(normalized)) ?? [];
  const partial = result && (result.workspaceOmissions > 0 || result.projectOmissions > 0 || result.rowLimit || result.timedOut);
  // Without a connected team there is nothing to say at all.
  const spokenFor = useDecisionPart(rows.length || error || partial ? 'open' : loading ? 'loading' : 'quiet');
  if (spokenFor || !loading && !result && !error) return null;
  return <section className="global-team-requests" aria-label={t.teamOpen}>
    <div className="global-team-requests-head"><div><h3>{t.teamPlans}{rows.length ? ` · ${rows.length} ${t.displayed}` : ''}</h3>
      {rows.length > 0 && <p>{t.teamIntro}</p>}</div>
      <button type="button" className="decision-subaction" disabled={loading} onClick={() => void refresh(true)} aria-label={t.reloadTeam}><RefreshCw size={15} aria-hidden="true" /> {t.refresh}</button></div>
    {loading ? <p className="section-copy" role="status">{t.checking}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {result && partial ?
      <p className="inline-note" role="status">{t.partial}{result.timedOut ? t.timeout : ''}: {t.omissions.replace('{workspaces}', String(result.workspaceOmissions)).replace('{projects}', String(result.projectOmissions))}{result.rowLimit ? t.rowLimit : ''}{t.teamCheck}</p> : null}
    {result && rows.length === 0 ? <p className="section-copy">{normalized ? t.noneTeam : t.noneOpen}</p> : null}
    {rows.length ? <ol className="global-team-request-rows">{rows.map((row) =>
      <li key={`${row.workspaceId}:${row.projectId}:${row.kind}:${row.request.id}`}>
        <div><span className="decision-meta">{row.projectName} · {t.workspace} {row.workspaceId.slice(0, 8)} · {row.request.requesterName}
          <time dateTime={row.request.createdAt}>{new Date(row.request.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time></span>
          {row.kind === 'single' ? <><strong>{row.request.title}</strong><small>{t.savedBox} {row.request.sourceRevision}</small></> :
            <><strong>{row.request.preview.source.title} → {row.request.preview.target.title}</strong><small>{t.boxes} {row.request.preview.source.revision} {t.and} {row.request.preview.target.revision}</small></>}</div>
        <button type="button" className="secondary-button" disabled={loading} onClick={() => onOpen({ workspaceId: row.workspaceId, projectId: row.projectId, requestId: row.request.id })}>{t.reviewRequest} <ArrowRight size={15} aria-hidden="true" /></button>
      </li>)}</ol> : null}
  </section>;
}
