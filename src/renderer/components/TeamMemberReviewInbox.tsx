import { useEffect, useState } from 'react';
import type { MemberTransferReceipt } from '../../main/team-member-transfer-store';
import type { TeamMemberReviewImport } from '../../main/team-member-review-import';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import './team-member-review-inbox.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

/** Host-only discovery. Quarantined bytes are not opened or integrated until the owner clicks. */
export function TeamMemberReviewInbox({ hosted, board }: {
  hosted: HostedTeamWorkspace;
  board: CollaborativeTeamBoard | null;
}) {
  const [receipts, setReceipts] = useState<MemberTransferReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [opened, setOpened] = useState<TeamMemberReviewImport | null>(null);
  const projectId = hosted.projectId;
  const workspaceId = hosted.workspaceId;

  useEffect(() => {
    let active = true;
    let pending = false;
    setReceipts([]); setLoading(true); setError(''); setOpened(null);
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const next = await window.studio.hostedTeamMemberReceipts(projectId);
        if (active) { setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId)); setError(''); }
      } catch (reason) {
        if (active) { setReceipts([]); setError(messageOf(reason)); }
      } finally { pending = false; if (active) setLoading(false); }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, workspaceId]);

  async function openReview(receipt: MemberTransferReceipt) {
    if (busyId) return;
    setBusyId(receipt.manifest.transferId); setOpened(null); setError('');
    try {
      const result = await window.studio.openHostedTeamMemberReview({ projectId,
        transferId: receipt.manifest.transferId });
      setOpened(result);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusyId(null); }
  }

  return <section className="team-member-review-inbox" aria-label="Eingegangene Mitgliederergebnisse">
    <div className="team-section-heading"><div><h3>Eingegangene Ergebnisse</h3>
      <p>Geteilte Git-Pakete warten getrennt vom Projekt-Checkout auf deine Prüfung.</p></div>
      <button type="button" className="text-button" onClick={() => {
        setLoading(true); setError('');
        void window.studio.hostedTeamMemberReceipts(projectId).then((next) => {
          setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId));
        }).catch((reason: unknown) => { setReceipts([]); setError(messageOf(reason)); })
          .finally(() => setLoading(false));
      }}>Aktualisieren</button></div>
    {error ? <p className="inline-error" role="alert">Ergebnisse nicht verfügbar: {error}</p> : null}
    {opened ? <p className="team-member-review-opened" role="status">Review-Ordner geöffnet. Der Projektstand wurde nicht geändert.
      {opened.hostAdvancedSinceBase ? ' Der Host ist seit der reservierten Basis weitergelaufen.' : ''}</p> : null}
    {loading && !receipts.length ? <p className="team-workspace-muted">Ergebnisse werden geladen…</p> : null}
    {!loading && !error && !receipts.length ? <p className="team-workspace-muted">Noch kein Ergebnis wurde ausdrücklich geteilt.</p> : null}
    {receipts.length ? <ul className="team-member-review-list">{receipts.map((receipt) => {
      const item = receipt.manifest;
      const memberName = hosted.members.find((member) => member.id === item.memberId)?.displayName ?? 'Ehemaliges Mitglied';
      const cardTitle = board?.cards.find((card) => card.id === item.cardId)?.title ?? `Karte ${item.cardId.slice(0, 8)}`;
      return <li key={item.transferId}>
        <div className="team-member-review-main"><div><strong>{cardTitle}</strong><span>{memberName} · {new Date(receipt.receivedAt).toLocaleString('de-DE')}</span></div>
          <button type="button" className="secondary-button" disabled={busyId !== null}
            onClick={() => void openReview(receipt)}>{busyId === item.transferId ? 'Prüfe Paket…' : 'Isoliert prüfen'}</button></div>
        <div className="team-member-review-meta"><span>{item.changedPaths.length} Dateien</span>
          <span>{Math.ceil(item.bundleBytes / 1024)} KiB</span>
          <span>{item.baseCommit.slice(0, 8)} → {item.headCommit.slice(0, 8)}</span>
          <span>Empfangen, noch nicht integriert</span></div>
        <details><summary>Übertragene Dateipfade</summary><ul>{item.changedPaths.map((path) => <li key={path}>{path}</li>)}</ul></details>
      </li>;
    })}</ul> : null}
  </section>;
}
