import type { ProjectSnapshot } from '../../shared/types';

const workflowState = { draft: 'Entwurf', running: 'läuft', paused: 'pausiert', done: 'beendet' };
const sessionState = { running: 'läuft', exited: 'beendet', stopped: 'gestoppt', failed: 'fehlgeschlagen' };

type Placement = { kind: string; detail: string };

/** Saved column configuration, workflow steps and recorded sessions have different meanings. */
export function projectAgentAssignments(snapshot: ProjectSnapshot): Map<string, Placement[]> {
  const result = new Map<string, Placement[]>();
  const add = (agentId: string, kind: string, detail: string) => {
    const rows = result.get(agentId) ?? [];
    rows.push({ kind, detail });
    result.set(agentId, rows);
  };
  const id = snapshot.project.id;
  const cards = new Map(snapshot.cards.filter(card => card.projectId === id).map(card => [card.id, card.title]));
  const columns = new Map(snapshot.columns.filter(column => column.projectId === id).map(column => [column.id, column]));
  const latest = new Map<string, ProjectSnapshot['sessions'][number]>();
  for (const session of snapshot.sessions) {
    if (session.projectId !== id) continue;
    const previous = latest.get(session.agentId);
    if (!previous || session.startedAt > previous.startedAt) latest.set(session.agentId, session);
    if (session.state === 'running') add(session.agentId, 'Laufende Sitzung', cards.get(session.cardId) ?? 'Karte nicht verfügbar');
  }
  for (const column of columns.values()) {
    if (column.agentId) add(column.agentId, 'Spalte', [column.name, column.autoStart ? 'Autostart' : 'manueller Start',
      column.model, column.effort].filter(Boolean).join(' · '));
  }
  for (const workflow of snapshot.workflows) {
    if (workflow.projectId !== id) continue;
    workflow.steps.forEach((step, index) => {
      if (!step.agentId) return;
      const label = columns.get(step.columnId)?.name;
      add(step.agentId, 'Workflow', [workflow.name, workflowState[workflow.state], `Schritt ${index + 1}`,
        label, step.model, step.effort, step.requireApproval ? 'Freigabe nötig' : null].filter(Boolean).join(' · '));
    });
  }
  for (const session of latest.values()) {
    if (session.state !== 'running') add(session.agentId, 'Letzte Sitzung',
      [cards.get(session.cardId) ?? 'Karte nicht verfügbar', sessionState[session.state],
        new Date(session.startedAt).toLocaleDateString('de-DE')].join(' · '));
  }
  return result;
}

export function AgentAssignments({ rows = [] }: { rows?: Placement[] }) {
  if (!rows.length) return <p className="agent-deployment-empty">Keine Zuordnung oder Sitzung in diesem Projekt.</p>;
  const list = (items: Placement[]) => <dl className="agent-deployments">
    {items.map(({ kind, detail }, index) => <div key={index}><dt>{kind}</dt><dd>{detail}</dd></div>)}
  </dl>;
  return <div className="agent-deployment-list">
    {list(rows.slice(0, 3))}
    {rows.length > 3 && <details><summary>Weitere Einträge ({rows.length - 3})</summary>{list(rows.slice(3))}</details>}
  </div>;
}
