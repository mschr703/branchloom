import { useState } from 'react';
import type { TeamMemberResultPreview as Preview } from '../../main/team-member-result-preview';
import './team-member-result-preview.css';

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const shortHash = (hash: string) => hash.slice(0, 8);

/** An explicitly requested inspection of the member's local Git shape, never a transfer. */
export function TeamMemberResultPreview({ workspaceId, projectId, cardId, runId }: {
  workspaceId: string; projectId: string; cardId: string; runId: string;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const inspect = async () => {
    setLoading(true); setError(''); setPreview(null);
    try {
      const result = await window.studio.previewTeamMemberResult({ workspaceId, projectId, cardId, runId });
      if (result.runId !== runId || result.cardId !== cardId) throw new Error('The preview does not match this card and run.');
      setPreview(result);
    } catch (reason) { setError(errorText(reason)); }
    finally { setLoading(false); }
  };

  return <section className="team-member-result-preview" aria-label="Lokale Ergebnisvorschau">
    <div className="team-member-result-preview-entry"><div><strong>Lokales Ergebnis</strong>
      <p>Git-Stand dieses Laufs auf deinem Gerät ansehen. Es wird kein Code hochgeladen.</p></div>
      <button type="button" className="text-button" disabled={loading} onClick={() => void inspect()}>
        {loading ? 'Prüfe…' : preview ? 'Erneut prüfen' : 'Ergebnis ansehen'}
      </button></div>
    {error ? <p className="inline-error" role="alert">Lokale Vorschau nicht verfügbar: {error}</p> : null}
    {preview ? <div className="team-member-result-preview-details" role="region" aria-label="Git-Ergebnis">
      <dl className="team-member-result-preview-meta">
        <div><dt>Branch</dt><dd><code>{preview.branch ?? 'Kein Branch'}</code></dd></div>
        <div><dt>Basis → Stand</dt><dd><code>{shortHash(preview.baseCommit)}</code><span aria-hidden="true"> → </span><code>{shortHash(preview.headCommit)}</code></dd></div>
      </dl>
      <div className="team-member-result-preview-list"><h4>Commits <span>{preview.commitCount}</span></h4>
        {preview.commits.length ? <ol>{preview.commits.map((commit) => <li key={commit.hash}><code>{shortHash(commit.hash)}</code><span>{commit.subject}</span></li>)}</ol> : <p>Keine Commits seit der reservierten Basis.</p>}
        {preview.commitsTruncated ? <small>Nur die ersten {preview.commits.length} Commits werden gezeigt.</small> : null}</div>
      <div className="team-member-result-preview-list"><h4>Geänderte Dateien <span>{preview.changedPaths.length}{preview.pathsTruncated ? '+' : ''}</span></h4>
        {preview.changedPaths.length ? <ul>{preview.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : <p>Keine geänderten Dateien gefunden.</p>}
        {preview.pathsTruncated ? <small>Die Dateiliste ist begrenzt.</small> : null}</div>
      {preview.blockers.length ? <div className="team-member-result-preview-blockers" role="note"><strong>Vor einer Weitergabe klären</strong>
        <ul>{preview.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></div> :
        <p className="team-member-result-preview-check">Die lokale Git-Struktur erfüllt die Vorprüfungen. Inhalte und Diff sind nicht geprüft.</p>}
      <p className="team-member-result-preview-boundary">Nur lokale Vorschau · kein Upload, Review oder Merge.</p>
    </div> : null}
  </section>;
}
