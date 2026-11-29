import { useEffect, useRef, useState } from 'react';
import type { MemberTransferReceipt } from '../../main/team-member-transfer-store';
import type { TeamMemberReviewImport } from '../../main/team-member-review-import';
import type { TeamMemberReviewDiff } from '../../main/team-member-review-diff';
import type { DiffFile } from '../../shared/diff-review';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import './team-member-review-inbox.css';

const messageOf = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

function ReviewDiffFile({ file }: { file: DiffFile }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="team-member-review-diff-file" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary><span>{file.path}</span><small>{file.lines.length} Zeilen</small></summary>
    {expanded ? <div className="team-member-review-diff-lines">{file.lines.map((line, index) =>
      <div className={`team-member-review-diff-line ${line.kind}`} key={`${index}:${line.oldLine}:${line.newLine}`}>
        <span className="team-member-review-diff-number" aria-hidden="true">{line.oldLine ?? ''}</span>
        <span className="team-member-review-diff-number" aria-hidden="true">{line.newLine ?? ''}</span>
        <code>{line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : line.kind === 'context' ? ' ' : ''}{line.text}</code>
      </div>)}</div> : null}
  </details>;
}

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
  const [diff, setDiff] = useState<TeamMemberReviewDiff | null>(null);
  const [diffError, setDiffError] = useState('');
  const request = useRef(0);
  const receiptGeneration = useRef(0);
  const receiptSequence = useRef(0);
  const projectId = hosted.projectId;
  const workspaceId = hosted.workspaceId;

  useEffect(() => {
    let active = true;
    let pending = false;
    const generation = ++receiptGeneration.current;
    request.current += 1;
    setReceipts([]); setLoading(true); setError(''); setOpened(null); setDiff(null); setDiffError('');
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const sequence = ++receiptSequence.current;
      const current = () => active && receiptGeneration.current === generation && receiptSequence.current === sequence;
      try {
        const next = await window.studio.hostedTeamMemberReceipts(projectId);
        if (current()) { setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId)); setError(''); }
      } catch (reason) {
        if (current()) { setReceipts([]); setError(messageOf(reason)); }
      } finally { pending = false; if (current()) setLoading(false); }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => { active = false; receiptGeneration.current += 1; receiptSequence.current += 1;
      request.current += 1; clearInterval(timer); };
  }, [projectId, workspaceId]);

  async function openReview(receipt: MemberTransferReceipt) {
    if (busyId) return;
    const currentRequest = ++request.current;
    setBusyId(receipt.manifest.transferId); setOpened(null); setDiff(null); setDiffError(''); setError('');
    try {
      const result = await window.studio.openHostedTeamMemberReview({ projectId,
        transferId: receipt.manifest.transferId });
      if (request.current !== currentRequest) return;
      setOpened(result);
      try {
        const preview = await window.studio.previewHostedTeamMemberReviewDiff({ projectId,
          transferId: receipt.manifest.transferId });
        if (request.current === currentRequest) setDiff(preview);
      } catch (reason) {
        if (request.current === currentRequest) setDiffError(messageOf(reason));
      }
    } catch (reason) { if (request.current === currentRequest) setError(messageOf(reason)); }
    finally { if (request.current === currentRequest) setBusyId(null); }
  }

  return <section className="team-member-review-inbox" aria-label="Eingegangene Mitgliederergebnisse">
    <div className="team-section-heading"><div><h3>Eingegangene Ergebnisse</h3>
      <p>Geteilte Git-Pakete warten getrennt vom Projekt-Checkout auf deine Prüfung.</p></div>
      <button type="button" className="text-button" onClick={() => {
        const generation = receiptGeneration.current;
        const sequence = ++receiptSequence.current;
        const current = () => receiptGeneration.current === generation && receiptSequence.current === sequence;
        setLoading(true); setError('');
        void window.studio.hostedTeamMemberReceipts(projectId).then((next) => {
          if (current()) setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId));
        }).catch((reason: unknown) => { if (current()) { setReceipts([]); setError(messageOf(reason)); } })
          .finally(() => { if (current()) setLoading(false); });
      }}>Aktualisieren</button></div>
    {error ? <p className="inline-error" role="alert">Ergebnisse nicht verfügbar: {error}</p> : null}
    {loading && !receipts.length ? <p className="team-workspace-muted">Ergebnisse werden geladen…</p> : null}
    {!loading && !error && !receipts.length ? <p className="team-workspace-muted">Noch kein Ergebnis wurde ausdrücklich geteilt.</p> : null}
    {receipts.length ? <ul className="team-member-review-list">{receipts.map((receipt) => {
      const item = receipt.manifest;
      const memberName = hosted.members.find((member) => member.id === item.memberId)?.displayName ?? 'Ehemaliges Mitglied';
      const cardTitle = board?.cards.find((card) => card.id === item.cardId)?.title ?? `Karte ${item.cardId.slice(0, 8)}`;
      return <li key={item.transferId}>
        <div className="team-member-review-main"><div><strong>{cardTitle}</strong><span>{memberName} · {new Date(receipt.receivedAt).toLocaleString('de-DE')}</span></div>
          <button type="button" className="secondary-button" disabled={busyId !== null}
            onClick={() => void openReview(receipt)}>{busyId === item.transferId ? 'Prüfe Paket…' : opened?.transferId === item.transferId ? 'Erneut prüfen' : 'Isoliert prüfen'}</button></div>
        <div className="team-member-review-meta"><span>{item.changedPaths.length} Dateien</span>
          <span>{Math.ceil(item.bundleBytes / 1024)} KiB</span>
          <span>{item.baseCommit.slice(0, 8)} → {item.headCommit.slice(0, 8)}</span>
          <span>Empfangen, noch nicht integriert</span></div>
        <details><summary>Übertragene Dateipfade</summary><ul>{item.changedPaths.map((path) => <li key={path}>{path}</li>)}</ul></details>
        {opened?.transferId === item.transferId ? <div className="team-member-review-preview" role="region" aria-label="Isolierter Ergebnis-Diff">
          <p className="team-member-review-opened" role="status">Review-Checkout geprüft. Der Projektstand wurde nicht geändert.</p>
          {opened.hostAdvancedSinceBase && !diff ? <p className="team-member-review-warning" role="status">Der Host ist seit der reservierten Basis weitergelaufen. Änderungen müssen vor einer Übernahme erneut verglichen werden.</p> : null}
          {busyId === item.transferId ? <p role="status">Diff wird gelesen…</p> : null}
          {diffError ? <p className="inline-error" role="alert">Diff-Vorschau nicht verfügbar: {diffError}</p> : null}
          {diff?.transferId === item.transferId ? <>
            <div className="team-member-review-preview-head"><strong>Änderungen im isolierten Checkout</strong><span>{diff.files.length} Dateien · {diff.baseCommit.slice(0, 8)} → {diff.headCommit.slice(0, 8)}</span></div>
            {diff.hostRelation === 'diverged' ? <p className="team-member-review-warning" role="status">Der Host hat sich von der reservierten Git-Basis entfernt. Diese Vorschau kann nicht direkt übernommen werden.</p>
              : diff.hostRelation === 'advanced' ? <p className="team-member-review-warning" role="status">Der Host hat seit der reservierten Basis weitere Commits. Vor einer Übernahme ist ein neuer Vergleich nötig.</p> : null}
            {diff.files.length ? diff.files.map((file) => <ReviewDiffFile key={`${diff.fingerprint}:${file.path}`} file={file} />)
              : <p>Keine textuellen Änderungen zwischen Basis und Ergebnis.</p>}
          </> : null}
          <p className="team-member-review-limit">Nur lesende Vorschau bis 256 KiB. Kein Merge, Testnachweis oder Freigabe. Der Review-Checkout liegt unter <code title={opened.reviewPath}>{opened.reviewPath}</code>.</p>
        </div> : null}
      </li>;
    })}</ul> : null}
  </section>;
}
