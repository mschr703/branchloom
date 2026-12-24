import { useEffect, useState } from 'react';
import type { TeamMemberResultPreview as Preview } from '../../main/team-member-result-preview';
import type { MemberTransferManifest, MemberTransferReceipt } from '../../main/team-member-transfer-store';
import { failureText } from '../failure-text';
import { useTeamWorkText, type TeamWorkPhrase } from './team-work-phrases-language';
import './team-member-result-preview.css';
const shortHash = (hash: string) => hash.slice(0, 8);

/** An explicitly requested inspection of the member's local Git shape, never a transfer. */
export function TeamMemberResultPreview({ workspaceId, projectId, cardId, runId, canShareResult }: {
  workspaceId: string; projectId: string; cardId: string; runId: string; canShareResult: boolean;
}) {
  const t = useTeamWorkText();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<MemberTransferManifest | null>(null);
  const [receipt, setReceipt] = useState<MemberTransferReceipt | null>(null);
  const [shareError, setShareError] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [diffReviewed, setDiffReviewed] = useState(false);
  const [cancelPrompt, setCancelPrompt] = useState(false);
  const [shareNotice, setShareNotice] = useState<TeamWorkPhrase | ''>('');

  useEffect(() => {
    let active = true;
    void window.studio.pendingTeamMemberResultShare({ workspaceId, projectId, cardId, runId })
      .then((result) => { if (active) setPending(result); })
      .catch((reason: unknown) => { if (active) setShareError(failureText(reason)); });
    return () => { active = false; };
  }, [workspaceId, projectId, cardId, runId]);

  const target = (transferId: string) => ({ workspaceId, projectId, cardId, runId, transferId });
  const shareAction = async (action: () => Promise<void>) => {
    setShareBusy(true); setShareError(''); setShareNotice('');
    try { await action(); } catch (reason) { setShareError(failureText(reason)); }
    finally { setShareBusy(false); }
  };

  const inspect = async () => {
    setLoading(true); setError(''); setPreview(null);
    try {
      const result = await window.studio.previewTeamMemberResult({ workspaceId, projectId, cardId, runId });
      if (result.runId !== runId || result.cardId !== cardId) throw new Error('Die Vorschau passt nicht zu dieser Karte und diesem Lauf.');
      setPreview(result);
    } catch (reason) { setError(failureText(reason)); }
    finally { setLoading(false); }
  };

  const openWorktree = async () => {
    setError('');
    try {
      const path = await window.studio.openTeamMemberWorktree({ workspaceId, projectId, cardId, runId });
      if (!path) throw new Error('Der lokale Worktree dieses Laufs ist nicht verfügbar.');
    } catch (reason) { setError(failureText(reason)); }
  };

  return <section className="team-member-result-preview" aria-label={t('Lokale Ergebnisvorschau')}>
    <div className="team-member-result-preview-entry"><div><strong>{t('Lokales Ergebnis')}</strong>
      <p>{t('Git-Stand dieses Laufs auf deinem Gerät ansehen. Es wird kein Code hochgeladen.')}</p></div>
      <button type="button" className="text-button" disabled={loading} onClick={() => void inspect()}>
        {loading ? t('Prüfe…') : preview ? t('Erneut prüfen') : t('Ergebnis ansehen')}
      </button></div>
    {error ? <p className="inline-error" role="alert">{t('Lokale Vorschau nicht verfügbar: {0}', t.message(error))}</p> : null}
    {preview ? <div className="team-member-result-preview-details" role="region" aria-label={t('Git-Ergebnis')}>
      <button type="button" className="text-button" onClick={() => void openWorktree()}>{t('Worktree zum Diff prüfen öffnen')}</button>
      <dl className="team-member-result-preview-meta">
        <div><dt>{t('Branch')}</dt><dd><code>{preview.branch ?? t('Kein Branch')}</code></dd></div>
        <div><dt>{t('Basis → Stand')}</dt><dd><code title={preview.baseCommit}>{shortHash(preview.baseCommit)}</code><span aria-hidden="true"> → </span><code title={preview.headCommit}>{shortHash(preview.headCommit)}</code></dd></div>
      </dl>
      <div className="team-member-result-preview-list"><h4>{t('Commits')} <span>{preview.commitCount}</span></h4>
        {preview.commits.length ? <ol>{preview.commits.map((commit) => <li key={commit.hash}><code>{shortHash(commit.hash)}</code><span>{commit.subject}</span></li>)}</ol> : <p>{t('Keine Commits seit der reservierten Basis.')}</p>}
        {preview.commitsTruncated ? <small>{t('Nur die ersten {0} Commits werden gezeigt.', preview.commits.length)}</small> : null}</div>
      <div className="team-member-result-preview-list"><h4>{t('Geänderte Dateien')} <span>{preview.changedPaths.length}{preview.pathsTruncated ? '+' : ''}</span></h4>
        {preview.changedPaths.length ? <ul>{preview.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : <p>{t('Keine geänderten Dateien gefunden.')}</p>}
        {preview.pathsTruncated ? <small>{t('Die Dateiliste ist begrenzt.')}</small> : null}</div>
      {preview.blockers.length ? <div className="team-member-result-preview-blockers" role="note"><strong>{t('Vor einer Weitergabe klären')}</strong>
        <ul>{preview.blockers.map((blocker) => <li key={blocker}>{t.message(blocker)}</li>)}</ul></div> :
        <p className="team-member-result-preview-check">{t('Die lokale Git-Struktur erfüllt die Vorprüfungen. Inhalte und Diff sind nicht geprüft.')}</p>}
      <p className="team-member-result-preview-boundary">{t('Diese Vorschau allein lädt nichts hoch und startet weder Review noch Merge.')}</p>
    </div> : null}
    {receipt ? <p className="team-member-result-share-receipt" role="status">{t('Dieses Paket ist beim Team-Host eingegangen. Es wartet dort auf eine gesonderte Prüfung; kein Merge wurde gestartet.')}</p> : null}
    {pending ? <div className="team-member-result-share" aria-label={t('Vorbereitete Ergebnisübergabe')}>
      <strong>{t('Vorbereitet für die Weitergabe')}</strong>
      <p>{t.rich('Stand {0}', <code>{shortHash(pending.headCommit)}</code>)} · {t('{0} Dateien', pending.changedPaths.length)} · {t('{0} KiB. Das Paket liegt bis zur Bestätigung nur auf deinem Gerät.', (pending.bundleBytes / 1024).toFixed(0))}</p>
      <label className="team-member-result-share-check"><input type="checkbox" checked={diffReviewed} disabled={shareBusy || !canShareResult}
        onChange={(event) => setDiffReviewed(event.currentTarget.checked)} />{t('Ich habe den vollständigen Diff im lokalen Worktree geprüft und will diesen Code an den Team-Host senden.')}</label>
      <div className="team-member-result-share-actions">
        {canShareResult ? <button type="button" className="primary-button" disabled={shareBusy || !diffReviewed} onClick={() => void shareAction(async () => {
          const result = await window.studio.sendTeamMemberResultShare(target(pending.transferId));
          setReceipt(result); setPending(null); setDiffReviewed(false);
        })}>{shareBusy ? t('Prüfe…') : t('Dieses Paket senden')}</button> : <span>{t('Für die Übertragung fehlt das Projektrecht.')}</span>}
        <button type="button" className="text-button" disabled={shareBusy} onClick={() => void shareAction(async () => {
          const result = await window.studio.checkTeamMemberResultShareReceipt(target(pending.transferId));
          if (result) { setReceipt(result); setPending(null); setDiffReviewed(false); }
          else setShareNotice('Für diese Transfer-ID liegt noch keine Host-Quittung vor. Dasselbe Paket kann erneut gesendet werden.');
        })}>{t('Empfang prüfen')}</button>
        {!cancelPrompt ? <button type="button" className="text-button" disabled={shareBusy} onClick={() => setCancelPrompt(true)}>{t('Paket verwerfen')}</button> : <>
          <button type="button" className="text-button" disabled={shareBusy} onClick={() => void shareAction(async () => {
            await window.studio.cancelTeamMemberResultShare(target(pending.transferId));
            setPending(null); setDiffReviewed(false); setCancelPrompt(false);
          })}>{t('Verwerfen bestätigen')}</button>
          <button type="button" className="text-button" disabled={shareBusy} onClick={() => setCancelPrompt(false)}>{t('Zurück')}</button>
        </>}
      </div>
    </div> : null}
    {!pending && !receipt && preview?.eligibleForContentReview ? <div className="team-member-result-share">
      <strong>{t('Ergebnis weitergeben')}</strong>
      <p>{t('Branchloom prüft zuerst den committed Inhalt und bereitet ein begrenztes Git-Paket vor. Bekannte Geheimnisse sperren die Weitergabe; die Prüfung kann unbekannte Geheimnisse nicht ausschließen.')}</p>
      {canShareResult ? <button type="button" className="text-button" disabled={shareBusy} onClick={() => void shareAction(async () => {
        const manifest = await window.studio.prepareTeamMemberResultShare({ workspaceId, projectId, cardId, runId,
          confirmedHeadCommit: preview.headCommit, confirmedOpen: preview.open?.seen });
        setPending(manifest);
      })}>{shareBusy ? t('Prüfe…') : t('Weitergabe vorbereiten')}</button> : <p>{t('Der Owner kann dir unter „Team → Mitglieder“ das Teilen von Ergebnissen erlauben.')}</p>}
    </div> : null}
    {shareNotice ? <p className="inline-note" role="status">{t(shareNotice)}</p> : null}
    {shareError ? <p className="inline-error" role="alert">{t('Ergebnisübergabe: {0}', t.message(shareError))}</p> : null}
  </section>;
}
