import { useEffect, useMemo, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPlanBundleDependency, TeamPlanBundleInput, TeamPlanBundlePreview, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const staleReply = (message: string) => /changed|stale|revision|409|withdrawn/i.test(message);

/** A two-box selection is a proposal until an authorized person confirms its exact server preview. */
export function TeamPlanBundleComposer({ workspaceId, projectId, snapshot, board, selectedIds,
  canPropose, canAccept, unavailable, onApplied, onPendingChange }: {
  workspaceId: string; projectId: string; snapshot: TeamWhiteboardSnapshot; board: CollaborativeTeamBoard | null;
  selectedIds: string[]; canPropose: boolean; canAccept: boolean; unavailable: boolean;
  onApplied: () => Promise<void>; onPendingChange: (pending: boolean) => void;
}) {
  const first = snapshot.nodes.find((node) => node.id === selectedIds[0]);
  const second = snapshot.nodes.find((node) => node.id === selectedIds[1]);
  const candidateEdges = useMemo(() => snapshot.edges.filter((edge) => edge.planState === 'draft' && !edge.cardId &&
    selectedIds.includes(edge.sourceId) && selectedIds.includes(edge.targetId)), [snapshot, selectedIds]);
  const [edgeId, setEdgeId] = useState('');
  const [sourceColumnId, setSourceColumnId] = useState('');
  const [targetColumnId, setTargetColumnId] = useState('');
  const [dependency, setDependency] = useState<TeamPlanBundleDependency | ''>('');
  const [preview, setPreview] = useState<TeamPlanBundlePreview | null>(null);
  const [mutationId, setMutationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // A changed pair must never inherit the previous pair's token or mutation ID.
  useEffect(() => {
    setEdgeId(''); setSourceColumnId(''); setTargetColumnId(''); setDependency('');
    setPreview(null); setMutationId(''); onPendingChange(false); setError(''); setNotice('');
  }, [workspaceId, projectId, selectedIds.join(':')]);

  const edge = candidateEdges.find((item) => item.id === edgeId);
  const source = edge ? snapshot.nodes.find((node) => node.id === edge.sourceId) : null;
  const target = edge ? snapshot.nodes.find((node) => node.id === edge.targetId) : null;
  const eligible = [first, second].every((node) => node && node.planState === 'draft' && !node.reference &&
    (node.shape === 'card' || node.shape === 'step'));
  const input: TeamPlanBundleInput | null = edge && source && target && sourceColumnId && targetColumnId && dependency
    ? { sourceNodeId: source.id, targetNodeId: target.id, edgeId: edge.id, sourceColumnId, targetColumnId, dependency }
    : null;
  const previewCurrent = Boolean(input && preview && preview.projectId === projectId &&
    preview.source.nodeId === source?.id && preview.source.revision === source.revision &&
    preview.target.nodeId === target?.id && preview.target.revision === target.revision &&
    preview.edge.id === edge?.id && preview.edge.revision === edge.revision &&
    preview.sourceColumnId === sourceColumnId && preview.targetColumnId === targetColumnId &&
    preview.dependency === dependency && board?.columns.some((column) => column.id === sourceColumnId) &&
    board?.columns.some((column) => column.id === targetColumnId));
  const canAct = (canAccept || canPropose) && eligible && !unavailable && Boolean(board?.columns.length);
  const invalidate = () => { setPreview(null); setMutationId(''); onPendingChange(false); setError(''); setNotice(''); };
  const columnName = (id: string) => board?.columns.find((column) => column.id === id)?.name ?? 'Spalte nicht mehr verfügbar';

  async function loadPreview() {
    if (!canAct || !input || busy) return;
    setBusy(true); setError(''); setNotice(''); setPreview(null); setMutationId(''); onPendingChange(false);
    try {
      const checked = await window.studio.previewTeamPlanBundle({ workspaceId, projectId, ...input });
      if (checked.projectId !== projectId || checked.sourceNodeId !== input.sourceNodeId ||
        checked.targetNodeId !== input.targetNodeId || checked.edgeId !== input.edgeId ||
        checked.sourceColumnId !== input.sourceColumnId || checked.targetColumnId !== input.targetColumnId ||
        checked.dependency !== input.dependency) throw new Error('Die Vorschau gehört zu einer anderen Auswahl.');
      setPreview(checked);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!canAct || !input || !preview || !previewCurrent || busy) return;
    const attemptId = mutationId || crypto.randomUUID();
    setMutationId(attemptId); onPendingChange(true); setBusy(true); setError(''); setNotice('');
    try {
      const args = { workspaceId, projectId, ...input, previewToken: preview.previewToken, mutationId: attemptId };
      const result = canAccept ? await window.studio.acceptTeamPlanBundle(args) :
        await window.studio.submitTeamPlanBundle(args);
      if (result.request.requestMutationId !== attemptId ||
        result.request.preview.previewToken !== preview.previewToken ||
        result.request.preview.sourceNodeId !== input.sourceNodeId ||
        result.request.preview.targetNodeId !== input.targetNodeId)
        throw new Error('Die Bestätigung gehört zu einem anderen Plan.');
      setMutationId(''); onPendingChange(false); setPreview(null);
      setNotice(canAccept ? 'Zwei Karten und die ausdrücklich gewählte Beziehung wurden übernommen. Kein Agent wurde gestartet.' :
        'Planungsantrag eingereicht. Noch keine Karten oder Agenten gestartet.');
      await onApplied();
    } catch (reason) {
      const message = messageOf(reason);
      setError(staleReply(message) ? `${message} Stand neu laden und eine neue Vorschau prüfen.` :
        `${message} Der Ausgang ist unklar. Prüfe die Anträge und sende bei Bedarf mit derselben Anfrage-ID erneut.`);
      if (staleReply(message)) { setPreview(null); setMutationId(''); onPendingChange(false); }
    } finally { setBusy(false); }
  }

  return <div className="team-plan-bundle-composer" aria-label="Gemeinsamen Plan prüfen">
    <h4>Gemeinsam planen</h4>
    <p className="team-plan-bundle-intro">Zwei ausgewählte Boxen. Die Linie ist zunächst nur eine Skizze; eine Aufgabenabhängigkeit entsteht ausschließlich nach deiner Wahl und Freigabe.</p>
    <div className="team-plan-bundle-pair">
      {[first, second].map((node, index) => <div key={node?.id ?? index}>
        <small>{index === 0 ? 'Auswahl 1' : 'Auswahl 2'}</small>
        <strong>{node?.title ?? 'Box nicht mehr vorhanden'}</strong>
        <span>Revision {node?.revision ?? '–'} · {node?.shape === 'card' ? 'Aufgabe' : node?.shape === 'step' ? 'Schritt' : 'Keine Aufgabe'}</span>
      </div>)}
    </div>
    {!eligible ? <p role="status">Beide Boxen müssen gespeicherte, noch nicht übernommene Aufgaben- oder Schrittentwürfe sein.</p> :
      candidateEdges.length === 0 ? <p role="status">Zwischen diesen Boxen fehlt eine gespeicherte Entwurfsverbindung.</p> : <>
        <label>Gespeicherte Verbindung<select value={edgeId} disabled={busy} onChange={(event) => { setEdgeId(event.currentTarget.value); invalidate(); }}>
          <option value="">Verbindung wählen</option>
          {candidateEdges.map((item) => <option key={item.id} value={item.id}>
            {snapshot.nodes.find((node) => node.id === item.sourceId)?.title} → {snapshot.nodes.find((node) => node.id === item.targetId)?.title}{item.label ? ` · ${item.label}` : ''}
          </option>)}</select></label>
        {edge ? <div className="team-plan-bundle-route">
          <label>Spalte für {source?.title}<select value={sourceColumnId} disabled={busy} onChange={(event) => { setSourceColumnId(event.currentTarget.value); invalidate(); }}>
            <option value="">Spalte wählen</option>{board?.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
          <label>Spalte für {target?.title}<select value={targetColumnId} disabled={busy} onChange={(event) => { setTargetColumnId(event.currentTarget.value); invalidate(); }}>
            <option value="">Spalte wählen</option>{board?.columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
          <label>Was soll der Pfeil bedeuten?<select value={dependency} disabled={busy} onChange={(event) => { setDependency(event.currentTarget.value as TeamPlanBundleDependency | ''); invalidate(); }}>
            <option value="">Bedeutung wählen</option>
            <option value="none">Nur visuelle Verbindung</option>
            <option value="source-before-target">{source?.title} vor {target?.title}</option>
            <option value="target-before-source">{target?.title} vor {source?.title}</option>
          </select></label>
        </div> : null}
        <button type="button" className="team-plan-bundle-preview-action" disabled={!canAct || !input || busy}
          onClick={() => void loadPreview()}>{busy && !preview ? 'Prüft…' : 'Planvorschau prüfen'}</button>
      </>}
    {preview && previewCurrent ? <div className="team-plan-bundle-preview" aria-label="Quellengebundene Planvorschau">
      <strong>Was übernommen wird</strong>
      <ol><li><b>{preview.source.title}</b><span>Revision {preview.source.revision} · {columnName(preview.sourceColumnId)}</span>
        {preview.source.description ? <p>{preview.source.description}</p> : null}</li>
        <li><b>{preview.target.title}</b><span>Revision {preview.target.revision} · {columnName(preview.targetColumnId)}</span>
          {preview.target.description ? <p>{preview.target.description}</p> : null}</li></ol>
      <p>Verbindung, Revision {preview.edge.revision}: {preview.dependency === 'none' ? 'keine Aufgabenabhängigkeit' :
        preview.dependency === 'source-before-target' ? `${preview.source.title} muss vor ${preview.target.title} fertig sein` :
          `${preview.target.title} muss vor ${preview.source.title} fertig sein`}.</p>
      <small>Beim Bestätigen werden Quellen, Rechte und Revisionen erneut geprüft. Kein Agent startet automatisch.</small>
      <button type="button" disabled={busy} onClick={() => void apply()}>{busy ? 'Prüft…' :
        mutationId ? 'Dieselbe Anfrage erneut senden' : canAccept ? 'Beide Aufgaben übernehmen' : 'Zur Admin-Prüfung einreichen'}</button>
    </div> : null}
    {!canAccept && !canPropose ? <p>Für eine Übernahme oder einen Antrag fehlen die Projektrechte.</p> : null}
    {unavailable ? <p>Lokale Änderungen oder eine unklare Verbindung zuerst klären.</p> : null}
    {error ? <p className="team-wb-promotion-error" role="alert">{error}</p> : null}
    {notice ? <p className="team-wb-notice" role="status">{notice}</p> : null}
  </div>;
}
