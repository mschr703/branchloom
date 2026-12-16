import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { DesignProof } from '../../shared/design-guide';
import type { ProofScope } from '../../shared/team-design-proofs';
import './design-proofs.css';

export function DesignProofs({ projectId, team, onOpenCard, onQa, refresh = 0, renderActions, onRemoved }: {
  projectId: string; team?: ProofScope; refresh?: number;
  renderActions?: (item: DesignProof) => ReactNode;
  onRemoved?: (runId: string) => void;
  onOpenCard?: (id: string) => void | Promise<void>; onQa?: (id: string) => void;
}) {
  const [proofs, setProofs] = useState<DesignProof[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [removeError, setRemoveError] = useState('');
  async function remove(item: DesignProof) {
    if (!window.confirm('Lokale Aufnahme zu „' + item.cardTitle + '“ löschen?' +
      (team ? ' Eine Freigabe auf dem Teamserver bleibt bestehen.' : ''))) return;
    try {
      await window.studio.removeLocalProof({ projectId, runId: item.sessionId, team });
      onRemoved?.(item.sessionId);
      setProofs(current => current.filter(proof => proof.sessionId !== item.sessionId));
      setRemoveError('');
    } catch { setRemoveError('Lokale Aufnahme konnte nicht gelöscht werden. Bitte prüfe den Projektzugriff.'); }
  }
  useEffect(() => {
    let current = true;
    let version = 0;
    const load = () => {
      const request = ++version;
      const result = team ? window.studio.teamDesignProofs?.(team) : window.studio.designProofs?.(projectId);
      void result?.then(items => {
        if (current && request === version) { setProofs(items); setError(''); }
      }).catch(() => {
        if (current && request === version) { setProofs([]); setError('Kartenaufnahmen konnten nicht geladen werden.'); }
      });
    };
    load();
    const unsubscribe = team ? window.studio.onTeamMemberWorkerEvent?.(event => {
      if (event.projectId === projectId && event.workspaceId === team.workspaceId && event.type === 'state') load();
    }) : window.studio.onSessionEvent?.(event => {
      if (event.type === 'state' && event.state === 'exited') load();
    });
    return () => { current = false; unsubscribe?.(); };
  }, [projectId, team?.workspaceId, team?.expectedMemberId, refresh]);
  if (error) return <p className="inline-error" role="alert">{error}</p>;
  if (!proofs.length) return null;
  const images = proofs.filter(item => item.image);
  const missing = proofs.filter(item => item.source === 'missing');
  const full = proofs.filter(item => item.source === 'storage');
  return <section className="design-proofs" aria-label="Aufnahmen aus Kartenläufen">
    <h3>Aufnahmen aus Kartenläufen</h3>
    <p>Die letzten acht Aufnahmen bleiben hier auf diesem Gerät. Prüfe am Bild, ob die Änderung zu sehen ist.</p>
    {removeError && <p role="alert">{removeError}</p>}
    {full.length > 0 && <p role="status">Lokaler Bildspeicher voll. Lösche alte Aufnahmen, um Platz für neue zu schaffen.
      Nicht gespeichert wurden Aufnahmen für {full.map(item => item.cardTitle).join(', ')}.</p>}
    {images.length > 0 && <div className="design-proof-list">{images.map(item =>
      <figure key={item.sessionId} className={expanded === item.sessionId ? 'expanded' : undefined}>
        <button type="button" className="design-proof-expand" aria-expanded={expanded === item.sessionId}
          aria-label={`Aufnahme „${item.cardTitle}“ ${expanded === item.sessionId ? 'verkleinern' : 'vergrößern'}`}
          onClick={() => setExpanded(expanded === item.sessionId ? null : item.sessionId)}>
          <img src={item.image!} alt={'Aufnahme zur Karte ' + item.cardTitle} />
        </button>
        <figcaption>{onOpenCard
          ? <button type="button" className="text-button" onClick={() => void onOpenCard(item.cardId)}>{item.cardTitle}<ArrowUpRight size={14} aria-hidden /></button>
          : <strong>{item.cardTitle}</strong>}
          <span>{item.source === 'browser' ? 'Agentenbrowser' : 'Vom Agenten geliefert'} · {new Date(item.capturedAt).toLocaleString('de-DE')} · Regeln v{item.revision}</span>
          {renderActions?.(item)}
          <button type="button" className="text-button" onClick={() => void remove(item)}>Lokal löschen</button>
        </figcaption>
      </figure>)}</div>}
    {missing.length > 0 && <details open={!images.length}><summary>Kein Screenshot eingegangen ({missing.length})</summary>
      <p>Nur bei sichtbaren Änderungen nötig. Bei nativen Apps muss der Agent selbst eine Aufnahme liefern.</p>
      {missing.map(item => <div key={item.sessionId} className="design-proof-missing">
        <span>{item.cardTitle} · {new Date(item.capturedAt).toLocaleString('de-DE')}</span>
        {onQa && <button className="text-button" type="button" onClick={() => onQa(item.cardId)}>Browser-QA öffnen</button>}
      </div>)}
    </details>}
  </section>;
}
