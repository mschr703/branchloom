import { useEffect, useRef, useState } from 'react';
import { PROOF_DENIED, PROOF_HEIGHT, PROOF_MAX, PROOF_TTL, PROOF_UNAVAILABLE, PROOF_WIDTH, validProofPixels,
  type HostedProofScope, type ProofImage, type ProofList, type ProofPreview, type ProofScope } from '../../shared/team-design-proofs';
import { DesignProofs } from './DesignProofs';

function ReviewImage({ picture, title, onReady }: { picture: string; title: string; onReady?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    try {
      const ctx = ref.current?.getContext('2d');
      if (!ctx || !validProofPixels(picture)) throw new Error();
      const rgb = atob(picture);
      const frame = ctx.createImageData(PROOF_WIDTH, PROOF_HEIGHT);
      for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        frame.data[j] = rgb.charCodeAt(i);
        frame.data[j + 1] = rgb.charCodeAt(i + 1);
        frame.data[j + 2] = rgb.charCodeAt(i + 2);
        frame.data[j + 3] = 255;
      }
      ctx.putImageData(frame, 0, 0);
      onReady?.();
    } catch { setFailed(true); }
  }, [picture]);
  return failed ? <p role="alert">Das Bild lässt sich nicht anzeigen.</p> :
    <canvas className="design-review-image" ref={ref} width={PROOF_WIDTH} height={PROOF_HEIGHT}
      role="img" aria-label={'Für den Owner sichtbares Bild zu ' + title} />;
}

function reason(error: unknown) {
  const detail = error instanceof Error ? error.message : '';
  if (detail.includes(PROOF_DENIED)) return PROOF_DENIED;
  if (detail.includes(PROOF_UNAVAILABLE)) return PROOF_UNAVAILABLE;
  if (detail.includes('aktualisieren')) return 'Bitte den Teamserver für die Bildfreigabe aktualisieren.';
  return 'Bildfreigabe konnte nicht bestätigt werden. Prüfe Verbindung und Projektzugriff.';
}

type Pending = ProofPreview & { runId: string };
type Props = { hosted?: false; scope: ProofScope; projectName: string; teamRuleRevision?: number | null }
  | { hosted: true; scope: HostedProofScope; projectName?: never; teamRuleRevision?: never };
export function TeamDesignProofs({ scope, projectName, hosted, teamRuleRevision }: Props) {
  const [list, setList] = useState<ProofList>();
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [ready, setReady] = useState('');
  const [image, setImage] = useState<ProofImage>();
  const sequence = useRef(0);

  useEffect(() => {
    if (!pending) return;
    const timeout = setTimeout(() => setPending(undefined), Math.max(0, pending.expiresAt - Date.now()));
    return () => {
      clearTimeout(timeout);
      void window.studio.cancelTeamProof(pending.token).catch(() => undefined);
    };
  }, [pending]);

  useEffect(() => {
    if (!image) return;
    const timeout = setTimeout(() => setImage(undefined), Math.max(0, image.expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [image]);

  useEffect(() => {
    if (busy || (!hosted && !window.studio.sharedProofs)) return;
    let active = true;
    const load = async () => {
      const request = ++sequence.current;
      try {
        const result = hosted ? await window.studio.hostedDesignProofs(scope) : await window.studio.sharedProofs(scope);
        if (!active || request !== sequence.current) return;
        if (result.workspaceId !== scope.workspaceId || result.projectId !== scope.projectId ||
          (hosted ? !result.owner : result.expectedMemberId !== scope.expectedMemberId)) throw new Error(PROOF_DENIED);
        setLoadError(''); setList(result);
        setPending(current => current && result.canShare && result.approvedRevision === current.revision &&
          !result.items.some(item => item.runId === current.runId) ? current : undefined);
        setImage(current => current && result.owner && result.items.some(item => item.runId === current.runId) ? current : undefined);
      } catch (error) {
        if (!active || request !== sequence.current) return;
        setList(undefined); setPending(undefined); setImage(undefined); setLoadError(reason(error));
      }
    };
    void load();
    const timer = setInterval(load, 20_000);
    window.addEventListener('focus', load);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', load); };
  }, [scope.workspaceId, scope.projectId, hosted, hosted ? null : scope.expectedMemberId, busy]);

  async function act(action: () => Promise<void>) {
    if (busy) return;
    sequence.current++; setError(''); setBusy(true);
    try { await action(); }
    catch (error) { setPending(undefined); setImage(undefined); setError(reason(error)); }
    finally { setBusy(false); }
  }

  return <>
    {!hosted && <DesignProofs projectId={scope.projectId} team={scope} teamRuleRevision={teamRuleRevision}
      onRemoved={runId => setPending(current => current?.runId === runId ? undefined : current)} renderActions={item => {
      if (!list?.approvedRevision || !list.canShare || item.source !== 'agent' ||
        list.items.some(proof => proof.runId === item.sessionId)) return null;
      if (item.revision !== list.approvedRevision || Date.parse(item.capturedAt) + PROOF_TTL <= Date.now())
        return <span>Nur lokal · Aufnahme oder Designregel ist abgelaufen.</span>;
      if (pending?.runId !== item.sessionId) return <button type="button" className="text-button" disabled={busy || !!pending}
        onClick={() => void act(async () => {
          const preview = await window.studio.previewTeamProof({ ...scope, runId: item.sessionId });
          setReady(''); setPending({ ...preview, runId: item.sessionId });
        })}>Bild für Owner prüfen</button>;
      return <div className="design-proof-review">
        <strong>Vorschau für den Owner von „{projectName}“</strong>
        <ReviewImage key={pending.token} picture={pending.picture} title={pending.cardTitle} onReady={() => setReady(pending.token)} />
        <p>Prüfe das Bild auf private Daten. Nur dieses Bild zu „{pending.cardTitle}“ wird auf dem Teamserver
          bis zu sieben Tage ab Laufende für den Owner sichtbar. Ein Widerruf löscht keine bereits erstellten Kopien.</p>
        <div className="design-proof-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setPending(undefined)}>Abbrechen</button>
          <button type="button" className="primary-button" disabled={busy || ready !== pending.token}
            onClick={() => void act(async () => {
              const result = await window.studio.publishTeamProof(pending.token);
              setList(result); setPending(undefined);
            })}>Dieses Bild mit dem Owner teilen</button>
        </div>
      </div>;
    }} />}
    {(loadError || error) && <p className="inline-error" role="alert">{loadError || error}</p>}
    {list?.approvedRevision && <section className="design-proofs" aria-label="Bildfreigaben">
      <h3>{list.owner ? 'Für dich freigegebene Bilder' : 'Deine Bildfreigaben'}</h3>
      <p>Regeln v{list.approvedRevision} · Maximal {PROOF_MAX} Bilder pro Projekt für bis zu sieben Tage ab Laufende.
        Bei einem Regelwechsel werden die Freigaben entfernt.</p>
      {!hosted && !list.canShare && <p>Teilen ist derzeit gesperrt. Bitte den Owner, die Ergebnisfreigabe und den Projektstatus zu prüfen.</p>}
      {!list.items.length && <p>Noch keine Bilder freigegeben.</p>}
      {list.items.map(item => <article className="design-proof-entry" key={item.runId}>
        <strong>{item.cardTitle}</strong>
        <p>{item.memberName} · sichtbar bis {new Date(item.expiresAt).toLocaleString('de-DE')}</p>
        {list.owner && image?.runId === item.runId &&
          <ReviewImage key={item.runId} picture={image.picture} title={item.cardTitle} />}
        <div className="design-proof-actions">
          {list.owner && <button className="text-button" type="button" disabled={busy}
            aria-expanded={image?.runId === item.runId} onClick={() => void act(async () => {
              if (image?.runId === item.runId) { setImage(undefined); return; }
              setImage(hosted
                ? await window.studio.hostedDesignProofImage({ ...scope, expectedMemberId: list.expectedMemberId,
                    runId: item.runId, revision: item.revision })
                : await window.studio.sharedProofImage({ ...scope, runId: item.runId }));
            })}>{image?.runId === item.runId ? 'Bild schließen' : 'Bild ansehen'}</button>}
          {!hosted && <button className="text-button" type="button" disabled={busy} onClick={() => void act(async () => {
            setList(await window.studio.removeTeamProof({ ...scope, runId: item.runId }));
            if (item.runId === image?.runId) setImage(undefined);
          })}>Freigabe aufheben</button>}
        </div>
      </article>)}
    </section>}
  </>;
}
