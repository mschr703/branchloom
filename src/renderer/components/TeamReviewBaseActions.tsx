import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { JointOpen, JointOverview } from '../../shared/team-joint-result';
import { reviewBaseMessages, type ReviewBasePreview, type ReviewBaseSharing, type ReviewBasePromote } from '../../shared/team-review-base';
import { reviewBaseMessage } from '../review-base-message';
import { useJointText, type JointPhrase, type JointText } from './joint-phrases-language';
import './team-review-base-actions.css';

export type ReviewTransition = { commit: string; revision: number; local: boolean };
export type PromoteReview = (input: ReviewBasePromote, expectedRevision: number) => void;

// The successful switch invalidates the source report. Its polling component may
// disappear before the local checkout is confirmed, so the dialog owns this request.
export function useReviewPromotion(onTransition: (value: ReviewTransition) => void) {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const promote: PromoteReview = async (input, expectedRevision) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError('');
    try {
      const result = await window.studio.promoteReviewBase(input);
      if (result.kind !== 'commit' || !result.ready || !result.checkoutPath || result.commit !== input.commit
        || result.localCommit !== input.commit || result.revision !== expectedRevision + 1)
        throw Error(reviewBaseMessages.unconfirmed);
      onTransition({ commit: input.commit, revision: result.revision, local: true });
      window.dispatchEvent(new Event('branchloom:team-base-changed'));
    } catch (reason) {
      setError(reviewBaseMessage(reason));
    } finally {
      running.current = false;
      setPending(false);
    }
  };
  return { promote, pending, error, reset: () => setError('') };
}

type Props = {
  onPromote: PromoteReview;
  status: JointOverview; target: JointOpen; disabled: boolean; paused: boolean; created: boolean;
  names: Map<string, string>; onTransition: (value: ReviewTransition) => void;
};
type Pending = 'read' | 'grant' | 'withdraw' | 'stage' | 'preview';
const progress = {
  read: 'Freigaben werden geprüft …', grant: 'Zustimmung wird gespeichert …',
  withdraw: 'Zustimmung wird zurückgezogen …', stage: 'Dateien und Git-Stand werden lokal geprüft …',
  preview: 'Branch und Berechtigungen werden geprüft …',
} as const satisfies Record<Pending, JointPhrase>;
const receipt = (t: JointText, at: string) => t.date(at, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** The existing permission only covers the owner's branch. A second device requires separate consent. */
export function TeamReviewBaseActions(props: Props) {
  const { target, status } = props;
  if (status.workspaceId !== target.workspaceId || status.projectId !== target.projectId
    || status.memberId !== target.memberId || status.groupId !== target.groupId || status.revision !== target.revision
    || !status.fingerprint || status.fingerprint !== target.fingerprint || status.parts.length < 2
    || !status.report || status.report.commit !== target.commit || status.report.outcome === 'fields-failed'
    || !status.parts.every(p => p.branchConsent?.granted && p.digest && p.canShare)
    || !window.studio.reviewBaseSharing || !window.studio.setReviewBaseSharing || !window.studio.stageReviewBase
    || !window.studio.prepareReviewBase || !window.studio.promoteReviewBase) return null;
  const key = [target.workspaceId, target.projectId, target.memberId, target.groupId, target.revision,
    target.commit, target.fingerprint, status.baseCommit, status.report.sharedAt, props.paused,
    ...status.parts.map(p => p.branchConsent!.revision)].join('/');
  return <ReviewSteps {...props} key={key} />;
}

function ReviewSteps({ status, target, disabled, paused, created, names, onTransition, onPromote }: Props) {
  const t = useJointText();
  const { commit, memberId } = target;
  const { owner, baseCommit } = status;
  const [sharing, setSharing] = useState<ReviewBaseSharing | null>();
  const [preview, setPreview] = useState<ReviewBasePreview | null>(null);
  const [grant, setGrant] = useState<string | null>(null);
  const [busy, setBusy] = useState<Pending | null>(null);
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const live = useRef(0);
  const writing = useRef(false);
  const proof = useRef('');
  const mine = status.parts.find(p => p.actorId === memberId);
  const files = status.parts.reduce((n, p) => n + p.fileCount, 0);
  const locked = Boolean(disabled || busy);
  const paired = !!(sharing?.mine || sharing?.peer);
  const awaitingPeer = paired && !sharing?.staged;
  const ready = owner && created && sharing !== undefined && !awaitingPeer;
  const peer = sharing && <bdi>{names.get(sharing.peerId) ?? t('Teammitglied')} · #{sharing.peerId.slice(0, 6)}</bdi>;
  const mayGrant = sharing && !sharing.mine && (!owner || created);

  function accept(view: ReviewBaseSharing | null) {
    if (view && (view.commit !== commit || view.baseCommit !== baseCommit || view.peerId === memberId
      || !status.parts.some(p => p.actorId === view.peerId) || !mine || view.baseRevision < 1
      || (view.staged && (!view.mine || !view.peer)))) throw Error(reviewBaseMessages.changed);
    const stamp = JSON.stringify([view?.seal, view?.staged, view?.baseRevision]);
    if (stamp !== proof.current) {
      setPreview(null); setGrant(null);
      proof.current = stamp;
    }
    setSharing(view);
  }

  useEffect(() => {
    let pending = false;
    let active = true;
    const read = async () => {
      if (!active || writing.current || document.hidden || pending) return;
      pending = true;
      const ticket = live.current;
      try {
        const view = await window.studio.reviewBaseSharing(target);
        if (!active || ticket !== live.current) return;
        accept(view);
      } catch (reason) {
        if (active && ticket === live.current) {
          setSharing(undefined); setPreview(null); setGrant(null);
          setNotice(reviewBaseMessage(reason));
        }
      } finally { pending = false; }
    };
    void read();
    const timer = setInterval(read, 7_000);
    document.addEventListener('visibilitychange', read);
    return () => { active = false; live.current++; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [commit, memberId, baseCommit]);

  useEffect(() => {
    if (!preview) return;
    const remaining = Date.parse(preview.expiresAt) - Date.now();
    const timeout = setTimeout(() => { setPreview(null); setNotice('Die Vorschau ist abgelaufen. Prüfe den Stand erneut.'); },
      Math.max(0, remaining));
    return () => clearTimeout(timeout);
  }, [preview]);
  useLayoutEffect(() => {
    if (preview || grant) anchor.current?.focus({ preventScroll: true });
  }, [preview, grant]);
  useEffect(() => {
    if (!owner && sharing?.staged) onTransition({ commit, revision: sharing.baseRevision + 1, local: false });
  }, [owner, sharing?.staged, sharing?.baseRevision, commit, onTransition]);

  async function act(action: Pending) {
    if (writing.current || locked || (paused && action !== 'withdraw' && action !== 'read')) return;
    const epoch = ++live.current;
    writing.current = true;
    setBusy(action); setNotice('');
    try {
      if (action === 'read') {
        const view = await window.studio.reviewBaseSharing(target);
        if (epoch === live.current) accept(view);
      } else if (action === 'grant' || action === 'withdraw') {
        if (!sharing || (action === 'grant' && (!mayGrant || grant !== sharing.seal))
          || (action === 'withdraw' && !sharing.mine)) return;
        const next = await window.studio.setReviewBaseSharing({ ...target, seal: sharing.seal,
          expectedRevision: sharing.revision, grant: action === 'grant' });
        if (epoch !== live.current) return;
        accept(next); setGrant(null);
      } else if (action === 'stage') {
        if (owner || !sharing?.mine || !sharing.peer || sharing.staged) return;
        const result = await window.studio.stageReviewBase({ ...target, seal: sharing.seal });
        if (epoch !== live.current) return;
        if (result.commit !== commit || result.expectedRevision !== sharing.baseRevision + 1 || result.fileCount !== files)
          throw Error(reviewBaseMessages.changed);
        onTransition({ commit, revision: result.expectedRevision, local: false });
        const next = await window.studio.reviewBaseSharing(target);
        if (epoch === live.current) accept(next);
      } else if (action === 'preview' && ready) {
        const result = await window.studio.prepareReviewBase(target);
        if (epoch !== live.current) return;
        if (result.baseCommit !== baseCommit || result.commit !== commit || result.fileCount !== files ||
          (sharing && result.expectedRevision !== sharing.baseRevision) || !(Date.parse(result.expiresAt) > Date.now()))
          throw Error(reviewBaseMessages.changed);
        setPreview(result);
      }
    } catch (reason) {
      if (epoch === live.current) {
        setNotice(reviewBaseMessage(reason)); setSharing(undefined); setPreview(null); setGrant(null);
      }
    } finally {
      if (epoch === live.current) { writing.current = false; setBusy(null); }
    }
  }

  if (!owner && sharing === null) return null;
  const state = sharing?.staged ? t('Kopie vorbereitet') : sharing?.mine && sharing.peer
    ? t('Beide zugestimmt') : sharing?.mine ? t('Wartet auf Zustimmung') : sharing?.peer ? t('Zustimmung offen') : null;
  return <section className="review-base" aria-label={t('Nächster Projektstand')}>
    <button type="button" ref={button} className="review-base-toggle" aria-expanded={open} disabled={!!busy}
      onClick={() => { setOpen(!open); setPreview(null); setGrant(null); }}>
      <span>{t('Mit diesem Stand weiterarbeiten')}</span>
      {state && <span>{state}</span>}<ArrowRight size={16} aria-hidden="true" />
    </button>
    {open && <div ref={anchor} tabIndex={-1} className="review-base-body">
      {notice && <p role="alert">{t.message(notice)} <button type="button" className="text-button" disabled={locked}
        onClick={() => void act('read')}>{t('Erneut prüfen')}</button></p>}
      {busy && <p role="status">{t(progress[busy])}</p>}
      {!notice && sharing === undefined && !busy && <p role="status">{t('Freigaben werden geprüft …')}</p>}
      {preview && ready ? <>
        <div className="review-base-path"><code title={baseCommit}>{baseCommit.slice(0, 12)}</code>
          <ArrowRight size={15} aria-label={t('wird ersetzt durch')} /><code title={commit}>{commit.slice(0, 12)}</code>
          <span>{t('{0} {0|Datei|Dateien}', files)}</span></div>
        <p>{t.rich('Neue Agentenläufe in diesem Projekt verwenden dann {0} als Ausgangsstand. Branchloom legt eine eigene Arbeitskopie an. Dein bisheriger Ordner bleibt unverändert.', <code>{preview.branch}</code>)}</p>
        <p>{sharing?.staged ? t.rich('{0} kann die vorbereitete Kopie anschließend aktivieren.', peer) :
          t('Andere Geräte brauchen den Commit im eigenen Git. Er wird beim Wechsel nicht hochgeladen.')}</p>
        <p className="review-base-impact">{t('Bisherige Dateifreigaben und gemeinsame Berichte dieses Projekts laufen ab. Während eines aktiven Laufs ist kein Wechsel möglich.')}</p>
        <div className="joint-actions">
          <button type="button" className="primary-button review-base-promote" disabled={locked || paused}
            onClick={() => {
              if (locked || paused || writing.current) return;
              if (!(Date.parse(preview.expiresAt) > Date.now())) {
                setPreview(null); setNotice('Die Vorschau ist abgelaufen. Prüfe den Stand erneut.'); return;
              }
              onPromote({ ...target, approval: preview.approval }, preview.expectedRevision);
            }}>{t('Projektstand für alle ändern')}</button>
          <button type="button" className="text-button" disabled={locked}
            onClick={() => { setPreview(null); button.current?.focus(); }}>{t('Abbrechen')}</button>
        </div>
      </> : grant && sharing ? <>
        <p>{owner ? t.rich('Die Beiträge zu {0} dürfen für dieses Projekt auch auf dem Gerät von {1} gespeichert werden. Das betrifft {2} {2|Datei|Dateien} aus den beiden Karten. Die Git-Basis muss bereits auf beiden Geräten vorhanden sein.', <code>{commit.slice(0, 12)}</code>, peer, files)
          : t.rich('Die Beiträge zu {0} dürfen für dieses Projekt auch auf deinem Gerät gespeichert werden. Das betrifft {1} {1|Datei|Dateien} aus den beiden Karten. Die Git-Basis muss bereits auf beiden Geräten vorhanden sein.', <code>{commit.slice(0, 12)}</code>, files)}</p>
        <p>{t('Beide Personen müssen zustimmen. Ein Widerruf holt bereits gespeicherte Dateien nicht zurück.')}</p>
        <div className="joint-actions">
          <button type="button" className="secondary-button review-base-confirm" disabled={locked || paused}
            onClick={() => void act('grant')}>{owner ? t('Kopie für das zweite Gerät erlauben') : t('Kopie auf diesem Gerät erlauben')}</button>
          <button type="button" disabled={locked} className="text-button" onClick={() => setGrant(null)}>{t('Abbrechen')}</button>
        </div>
      </> : sharing !== undefined && !notice ? <>
        {owner && !created && <p>{t('Lege zuerst den geprüften Branch auf diesem Gerät an. Ein bereits vorhandener Branch wird erneut geprüft.')}</p>}
        {sharing && <>
          <div className="review-base-path"><code title={commit}>{commit.slice(0, 12)}</code>
            <span>{t.rich('mit {0}', peer)}</span><span>{t('Freigaben bis {0}', receipt(t, sharing.expiresAt))}</span></div>
          <p>{sharing.staged ? owner ? t('Das zweite Gerät hat die Kopie bestätigt. Prüfe jetzt den Wechsel.')
            : <><Check size={14} aria-hidden="true" /> {t('Auf diesem Gerät vorbereitet. Sobald der Projektstand wechselt, kannst du die Kopie verwenden.')}</>
            : sharing.mine && sharing.peer ? owner ? t('Der zweite Autor muss die Kopie noch auf seinem Gerät vorbereiten.')
              : t('Prüfe und speichere die freigegebenen Dateien in einer separaten Arbeitskopie. Dein bisheriger Ordner bleibt unverändert.')
            : sharing.mine ? t('Du hast zugestimmt. Die zweite Zustimmung fehlt noch.')
            : t('Eine getrennte Kopie auf dem zweiten Gerät braucht eine eigene Freigabe für beide Beiträge.')}</p>
          <div className="joint-actions">
            {mayGrant && <button type="button" className="secondary-button small review-base-grant" disabled={locked || paused}
              onClick={() => setGrant(sharing.seal)}>{t('Kopie erlauben …')}</button>}
            {!owner && sharing.mine && sharing.peer && !sharing.staged && <button type="button"
              className="primary-button review-base-stage" disabled={locked || paused} onClick={() => void act('stage')}>
              {t('Auf diesem Gerät vorbereiten')}</button>}
            {sharing.mine && <button type="button" className="text-button review-base-revoke" disabled={locked}
              onClick={() => void act('withdraw')}>{t('Zustimmung zurückziehen')}</button>}
          </div>
        </>}
        {ready && <button type="button" className={paired ? 'secondary-button review-base-prepare' : 'text-button review-base-prepare'}
          disabled={locked || paused} onClick={() => void act('preview')}>
          {sharing && !paired ? t('Ohne zweite Kopie über eigenes Git fortfahren …') : t('Projektstand prüfen …')}</button>}
      </> : null}
    </div>}
  </section>;
}
