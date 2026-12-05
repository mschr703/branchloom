import { useEffect, useRef, useState } from 'react';
import { teamManagerDecisionItems, type TeamManagerDecisionItem } from '../team-manager-decisions';
import './team-manager-decisions.css';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const MAX_VISIBLE = 5;

/** A small, source-backed project view. The existing inboxes remain responsible for decisions. */
export function TeamManagerDecisionOverview({ workspaceId, projectId, onOpenNode }: {
  workspaceId: string; projectId: string; onOpenNode: (nodeId: string) => void;
}) {
  const [items, setItems] = useState<TeamManagerDecisionItem[]>([]);
  const [limited, setLimited] = useState(false);
  const [observedAt, setObservedAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sequence = useRef(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    const generation = ++sequence.current;
    setItems([]); setLimited(false); setObservedAt(''); setLoading(true); setError(''); setNotice('');
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const current = () => active && sequence.current === generation;
      try {
        const workspace = await window.studio.teamWorkspace(workspaceId);
        const project = workspace.projects.find((item) => item.id === projectId);
        if (!['owner', 'admin'].includes(workspace.member.role) || !project?.canAcceptPlan)
          throw new Error('Current project approval rights are unavailable.');
        const [tasks, bundles] = await Promise.all([
          window.studio.listTeamPlanRequests({ workspaceId, projectId }),
          window.studio.listTeamPlanBundles({ workspaceId, projectId }),
        ]);
        if (!current()) return;
        const latest = await window.studio.teamWorkspace(workspaceId);
        if (!['owner', 'admin'].includes(latest.member.role) ||
          !latest.projects.some((item) => item.id === projectId && item.canAcceptPlan))
          throw new Error('Current project approval rights are unavailable.');
        if (current()) {
          setItems(teamManagerDecisionItems(projectId, tasks, bundles));
          setLimited(tasks.length === 100 || bundles.length === 100);
          setObservedAt(new Date().toISOString()); setError(''); setLoading(false);
        }
      } catch (reason) {
        if (current()) { setItems([]); setLimited(false); setObservedAt('');
          setError(messageOf(reason)); setLoading(false); }
      } finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 8_000);
    const visible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; sequence.current += 1; clearInterval(timer);
      document.removeEventListener('visibilitychange', visible); };
  }, [workspaceId, projectId]);

  const openRequest = (item: TeamManagerDecisionItem) => {
    const id = item.kind === 'task' ? `team-plan-request-${item.id}` : `team-plan-bundle-request-${item.id}`;
    const target = document.getElementById(id);
    if (target) { setNotice(''); target.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }
    else setNotice('Der Antrag ist nicht mehr in der geladenen Prüfungsliste. Aktualisiere das Teamprojekt.');
  };
  return <section className="team-manager-decisions" aria-label="Meine Teamentscheidungen">
    <header><div><h3>Was braucht meine Entscheidung?</h3>
      <p>Offene Anträge aus dem gemeinsamen Whiteboard. Die Freigabe erfolgt am Originalantrag.</p></div>
      {observedAt ? <time dateTime={observedAt}>Stand {new Date(observedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</time> : null}
    </header>
    {loading ? <p role="status">Entscheidungen werden geladen …</p> : error ?
      <p className="inline-error" role="alert">Entscheidungen nicht erreichbar: {error}</p> :
      items.length ? <><ol>{items.slice(0, MAX_VISIBLE).map((item) => <li key={`${item.kind}:${item.id}`}>
        <div><small>{item.kind === 'task' ? 'Eine Aufgabenbox' : 'Zwei Aufgabenboxen'} · von {item.requesterName}</small>
          <strong>{item.title}</strong><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
        <div className="team-manager-decision-actions"><button type="button" onClick={() => openRequest(item)}>Antrag prüfen</button>
          <button type="button" onClick={() => onOpenNode(item.sourceNodeId)}>Quelle öffnen</button></div>
      </li>)}</ol>
        {items.length > MAX_VISIBLE ? <p>{items.length - MAX_VISIBLE} weitere geladene Anträge stehen in den Prüfbereichen.</p> : null}
        {limited ? <p>Die Koordinatorliste ist auf 100 Anträge je Art begrenzt; weitere können fehlen.</p> : null}
      </> : <p>Keine offenen Whiteboard-Anträge in den geladenen Koordinatorlisten.</p>}
    {notice ? <p role="status">{notice}</p> : null}
  </section>;
}
