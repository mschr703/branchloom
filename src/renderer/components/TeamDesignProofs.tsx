import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PROOF_DENIED, PROOF_HEIGHT, PROOF_MAX, PROOF_TTL, PROOF_UNAVAILABLE, PROOF_WIDTH, validProofPixels,
  type HostedProofScope, type ProofImage, type ProofList, type ProofPreview, type ProofScope } from '../../shared/team-design-proofs';
import { DesignProofs, ProofCard } from './DesignProofs';
import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { codeLimitText, type CodeLimit } from '../team-code-limit';
import { useTeamRunText, type TeamRunPhrase } from './team-run-phrases-language';

function ReviewImage({ picture, title, onReady }: { picture: string; title: string; onReady?: () => void }) {
  const t = useTeamRunText();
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
  return failed ? <p role="alert">{t('Das Bild lässt sich nicht anzeigen.')}</p> :
    <canvas className="design-review-image" ref={ref} width={PROOF_WIDTH} height={PROOF_HEIGHT}
      role="img" aria-label={t('Für den Owner sichtbares Bild zu {0}', title)} />;
}

function reason(error: unknown): TeamRunPhrase {
  const detail = error instanceof Error ? error.message : '';
  if (detail.includes(PROOF_DENIED)) return PROOF_DENIED;
  if (detail.includes(PROOF_UNAVAILABLE)) return PROOF_UNAVAILABLE;
  if (detail.includes('aktualisieren')) return 'Bitte den Teamserver für die Bildfreigabe aktualisieren.';
  return 'Bildfreigabe konnte nicht bestätigt werden. Prüfe Verbindung und Projektzugriff.';
}

type Pending = ProofPreview & { runId: string };
type Props = { onOpenCard?: (cardId: string) => void | Promise<void>; refresh?: number } & (
  | { hosted?: false; scope: ProofScope; projectName: string; teamRuleRevision?: number | null;
      reviewAllowed?: boolean; ownerView?: boolean; cardId?: string; codeLimit?: CodeLimit }
  | { hosted: true; scope: HostedProofScope; projectName?: never; teamRuleRevision?: never;
      reviewAllowed?: never; ownerView?: never; cardId?: never; codeLimit?: never }
);

export function TeamDesignProofs(props: Props) {
  const identity = [props.scope.workspaceId, props.scope.projectId, props.hosted ? null : props.scope.expectedMemberId,
    props.teamRuleRevision, props.reviewAllowed, props.ownerView, props.cardId, props.codeLimit];
  return <ProofSession key={JSON.stringify(identity)} {...props} />;
}

function ProofSession({ scope, projectName, hosted, teamRuleRevision, ownerView, reviewAllowed, onOpenCard, refresh, cardId, codeLimit }: Props) {
  const language = useUiLanguage();
  const t = previewLabels(language);
  const work = useTeamRunText();
  const [list, setList] = useState<ProofList>();
  const [error, setError] = useState<TeamRunPhrase | ''>('');
  const [loadError, setLoadError] = useState<TeamRunPhrase | ''>('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [ready, setReady] = useState('');
  const [image, setImage] = useState<ProofImage & { reader: string; revision: number }>();
  const sequence = useRef(0);
  const mounted = useRef(false);
  useEffect(() => { setError(''); }, [refresh]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function visibleList(result: ProofList): ProofList {
    if (result.workspaceId !== scope.workspaceId || result.projectId !== scope.projectId ||
      (hosted ? !result.owner : result.expectedMemberId !== scope.expectedMemberId) ||
      (ownerView !== undefined && result.owner !== ownerView) ||
      (!result.owner && result.items.some(item => item.memberId !== result.expectedMemberId))) throw new Error(PROOF_DENIED);
    if ((teamRuleRevision !== undefined && result.approvedRevision !== null && teamRuleRevision !== result.approvedRevision) ||
      result.items.some(item => item.revision !== result.approvedRevision)) throw new Error(PROOF_UNAVAILABLE);
    return { ...result, items: result.items.filter(item => item.expiresAt > Date.now() &&
      (cardId === undefined || item.cardId === cardId)) };
  }

  useEffect(() => {
    if (!pending) return;
    const timeout = setTimeout(() => setPending(undefined), Math.max(0, pending.expiresAt - Date.now()));
    return () => {
      clearTimeout(timeout);
      void window.studio.cancelTeamProof(pending.token).catch(() => undefined);
    };
  }, [pending]);

  // Hide expired titles and card links as well as pixels, even between list refreshes.
  useEffect(() => {
    if (!list?.items.length) return;
    const expires = Math.min(...list.items.map(item => item.expiresAt));
    const timeout = setTimeout(() => {
      const now = Date.now();
      setList(current => current && { ...current, items: current.items.filter(item => item.expiresAt > now) });
      setImage(current => current && current.expiresAt > now ? current : undefined);
    }, Math.max(0, expires - Date.now()));
    return () => clearTimeout(timeout);
  }, [list]);

  useEffect(() => {
    if (busy || codeLimit || reviewAllowed === false) return;
    let active = true;
    const load = async () => {
      const request = ++sequence.current;
      try {
        const result = visibleList(hosted ? await window.studio.hostedDesignProofs(scope) : await window.studio.sharedProofs(scope));
        if (!active || request !== sequence.current) return;
        setLoadError(''); setList(result);
        setPending(current => current && result.canShare && result.approvedRevision === current.revision &&
          !result.items.some(item => item.runId === current.runId) ? current : undefined);
        setImage(current => current && result.owner && current.reader === result.expectedMemberId &&
          result.items.some(item => item.runId === current.runId && item.revision === current.revision &&
            item.expiresAt === current.expiresAt) ? current : undefined);
      } catch (error) {
        if (!active || request !== sequence.current) return;
        setList(undefined); setPending(undefined); setImage(undefined); setLoadError(reason(error));
      }
    };
    void load();
    const timer = setInterval(load, 20_000);
    window.addEventListener('focus', load);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', load); };
  }, [scope.workspaceId, scope.projectId, hosted, hosted ? null : scope.expectedMemberId, busy, refresh, reviewAllowed, codeLimit]);

  async function act(action: () => Promise<void>) {
    if (busy) return;
    sequence.current++; setError(''); setBusy(true);
    try { await action(); }
    catch (error) { setList(undefined); setPending(undefined); setImage(undefined); setError(reason(error)); }
    finally { setBusy(false); }
  }

  const local = !hosted && <DesignProofs projectId={scope.projectId} team={scope} teamRuleRevision={teamRuleRevision}
    refresh={refresh} onOpenCard={onOpenCard} cardId={cardId}
    onRemoved={runId => setPending(current => current?.runId === runId ? undefined : current)} renderActions={item => {
      if (!list?.approvedRevision || !list.canShare || item.source !== 'agent' ||
        list.items.some(proof => proof.runId === item.sessionId)) return null;
      if (item.revision !== list.approvedRevision || Date.parse(item.capturedAt) + PROOF_TTL <= Date.now())
        return <span>{work('Nur lokal')} · {work('Aufnahme oder Designregel ist abgelaufen.')}</span>;
      if (pending?.runId !== item.sessionId) return <button type="button" className="text-button" disabled={busy || !!pending}
        onClick={() => void act(async () => {
          const preview = await window.studio.previewTeamProof({ ...scope, runId: item.sessionId });
          if (!mounted.current || preview.revision !== item.revision || preview.expiresAt <= Date.now()) {
            void window.studio.cancelTeamProof(preview.token).catch(() => undefined);
            throw new Error(PROOF_UNAVAILABLE);
          }
          setReady(''); setPending({ ...preview, runId: item.sessionId });
        })}>{work('Bild für Owner prüfen')}</button>;
      return <div className="design-proof-review">
        <strong>{work('Vorschau für den Owner von „{0}“', projectName)}</strong>
        <ReviewImage key={pending.token} picture={pending.picture} title={pending.cardTitle} onReady={() => setReady(pending.token)} />
        <p>{work('Prüfe das Bild auf private Daten. Nur dieses Bild zu „{0}“ wird auf dem Teamserver bis zu sieben Tage ab Laufende für den Owner sichtbar. Ein Widerruf löscht keine bereits erstellten Kopien.', pending.cardTitle)}</p>
        <div className="design-proof-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setPending(undefined)}>{work('Abbrechen')}</button>
          <button type="button" className="primary-button" disabled={busy || ready !== pending.token}
            onClick={() => void act(async () => {
              const result = await window.studio.publishTeamProof(pending.token);
              setList(visibleList(result)); setPending(undefined);
            })}>{work('Dieses Bild mit dem Owner teilen')}</button>
        </div>
      </div>;
    }} />;
  return <>
    {!ownerView && local}
    {(loadError || error) && <p className="inline-error" role="alert">{cardId && loadError === PROOF_DENIED ? t('proofAccess') : loadError ? work(loadError) : error && work(error)}</p>}
    {codeLimit ? <p className="design-proof-status">{codeLimitText(language, codeLimit)}</p>
      : (reviewAllowed === false || (reviewAllowed && list?.approvedRevision === null)) &&
        <p className="design-proof-status">{t('proofRules')}</p>}
    {reviewAllowed && !codeLimit && !list && !loadError && !error && <p className="design-proof-status" role="status">{t('loadingCaptures')}</p>}
    {list?.approvedRevision && <section className="design-proofs" aria-label={work('Bildfreigaben')}>
      <h3>{list.owner ? work('Für dich freigegebene Bilder') : work('Deine Bildfreigaben')}</h3>
      <p>{work('Regeln v{0}', list.approvedRevision)} · {work('Maximal {0} Bilder pro Projekt für bis zu sieben Tage ab Laufende. Bei einem Regelwechsel werden die Freigaben entfernt.', PROOF_MAX)}</p>
      {!hosted && !list.canShare && <p>{work('Du kannst derzeit keine eigenen Bilder teilen. Prüfe Ergebnisfreigabe und Projektstatus.')}</p>}
      {!list.items.length && <p>{cardId ? t('noSharedProofs') : work('Noch keine Bilder freigegeben.')}</p>}
      {list.items.map(item => <article className="design-proof-entry" key={item.runId}
        aria-label={`${work('Aufnahme „{0}“', item.cardTitle)} · ${work('Lauf #{0}', item.runId.slice(0, 6))}`}>
        <div>
          <ProofCard cardId={item.cardId} title={item.cardTitle} onOpenCard={onOpenCard} />
          <p><bdi>{item.memberName}</bdi> · {work('Lauf #{0}', item.runId.slice(0, 6))} · {work('freigegeben am {0}', work.date(item.sharedAt))}</p>
          <p>{work('Sichtbar bis {0}', work.date(item.expiresAt))}</p>
        </div>
        <div className="design-proof-actions">
          {list.owner && <button className="text-button" type="button" disabled={busy}
            aria-expanded={image?.runId === item.runId} onClick={() => void act(async () => {
              if (image?.runId === item.runId) { setImage(undefined); return; }
              const next = hosted
                ? await window.studio.hostedDesignProofImage({ ...scope, expectedMemberId: list.expectedMemberId,
                    runId: item.runId, revision: item.revision })
                : await window.studio.sharedProofImage({ ...scope, runId: item.runId });
              if (next.runId !== item.runId || next.expiresAt !== item.expiresAt || next.expiresAt <= Date.now())
                throw new Error(PROOF_UNAVAILABLE);
              setImage({ ...next, reader: list.expectedMemberId, revision: item.revision });
            })}>{image?.runId === item.runId ? work('Bild schließen') : work('Bild ansehen')}</button>}
          {!hosted && <button className="text-button" type="button" disabled={busy} onClick={() => void act(async () => {
            setList(visibleList(await window.studio.removeTeamProof({ ...scope, runId: item.runId })));
            if (item.runId === image?.runId) setImage(undefined);
          })}>{work('Freigabe aufheben')}</button>}
        </div>
        {list.owner && image?.runId === item.runId &&
          <ReviewImage key={item.runId} picture={image.picture} title={item.cardTitle} />}
      </article>)}
    </section>}
    {ownerView && local}
  </>;
}
