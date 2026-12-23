import { useLayoutEffect, useRef, useState } from 'react';
import { Check, GitBranch } from 'lucide-react';
import type { JointOverview, JointPart, JointScope, JointBranchCreated, JointBranchPreview } from '../../shared/team-joint-result';
import { TeamReviewBaseActions, type ReviewTransition, type PromoteReview } from './TeamReviewBaseActions';
import { useJointText } from './joint-phrases-language';
import './joint-branch-actions.css';

type Props = {
  status: JointOverview; scope: JointScope; paused: boolean; disabled: boolean; viewed: boolean;
  names?: Map<string, string>; onPromote?: PromoteReview; onTransition?: (value: ReviewTransition) => void;
  onApproved: (next: JointOverview) => void; onError: (reason: unknown) => void;
};

export function JointBranchActions(props: Props) {
  const { status, paused } = props;
  if (!status.report || !status.fingerprint || status.report.outcome === 'fields-failed'
    || !status.parts.every(p => p.branchConsent) || !window.studio.setJointBranchConsent
    || (!status.owner && status.parts.every(p => p.actorId !== status.memberId))) return null;
  const revision = status.parts.map(p => p.branchConsent!.revision).join('-');
  return <BranchActions {...props} key={status.fingerprint + revision + paused} />;
}

function BranchActions({ status, scope, paused, disabled, viewed, names, onTransition, onPromote, onApproved, onError }: Props) {
  const t = useJointText();
  const [confirm, setConfirm] = useState<JointPart | null>(null);
  const [preview, setPreview] = useState<JointBranchPreview | null>(null);
  const [created, setCreated] = useState<JointBranchCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const commit = status.report!.commit;
  const target = { ...scope, fingerprint: status.fingerprint!, confirmed: true as const, commit };
  const granted = status.parts.filter(p => p.branchConsent!.granted).length;
  const mine = status.parts.filter(p => p.actorId === scope.memberId);
  const ready = granted === status.parts.length;
  useLayoutEffect(() => () => { generation.current++; }, []);
  useLayoutEffect(() => {
    if (confirm || preview || created) anchor.current?.focus({ preventScroll: true });
  }, [confirm, preview, created]);

  async function act(kind: 'permit' | 'revoke' | 'prepare' | 'create', part?: JointPart) {
    if (disabled || busy || (paused && kind !== 'revoke')) return;
    const token = ++generation.current;
    setBusy(true);
    try {
      if ((kind === 'permit' || kind === 'revoke') && part?.branchConsent) {
        const response = await window.studio.setJointBranchConsent({ ...target, selection: status.selection,
          cardId: part.cardId, runId: part.runId, expectedRevision: part.branchConsent.revision, grant: kind === 'permit' });
        if (token === generation.current) onApproved(response);
      } else if (kind === 'prepare' && ready && viewed && status.owner) {
        const view = await window.studio.prepareJointBranch(target);
        if (token === generation.current) setPreview(view);
      } else if (kind === 'create' && preview && ready && viewed && status.owner) {
        const result = await window.studio.createJointBranch({ ...target, approval: preview.approval });
        if (token === generation.current) { setCreated(result); setPreview(null); }
      }
    } catch (reason) { if (token === generation.current) onError(reason); }
    finally { if (token === generation.current) setBusy(false); }
  }

  return <section className="joint-branch" aria-label={t('Lokaler Projektbranch')}>
    <div className="joint-branch-heading"><GitBranch size={16} aria-hidden="true" />
      <strong>{t('Als Projektbranch übernehmen')}</strong>
      <span>{t('{0} von {1} freigegeben', granted, status.parts.length)}</span></div>
    <div tabIndex={-1} ref={anchor}>
      {confirm ? <>
        <p>{t.rich('Darf der Owner deinen Beitrag aus Karte #{0} im geprüften Stand {1} dauerhaft als lokalen Git-Branch speichern? Eine bereits erstellte Kopie bleibt nach Widerruf bestehen.', confirm.cardId.slice(0, 6), <code>{commit.slice(0, 12)}</code>)}</p>
        <div className="joint-actions">
          <button type="button" className="secondary-button joint-branch-confirm-permit"
            disabled={busy || disabled || paused} onClick={() => void act('permit', confirm)}>{t('Diesen Stand erlauben')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(null)}>{t('Abbrechen')}</button>
        </div></> : preview ? <>
        <p>{t.rich('Neuer Branch {0} in {1}', <code>{preview.branch}</code>, <bdi>{preview.directory}</bdi>)}</p>
        <p>{t.rich('Von {0} auf {1}. Dein aktiver Branch und deine Dateien bleiben unverändert. Kein Push.', <code>{preview.baseCommit.slice(0, 12)}</code>, <code>{preview.commit.slice(0, 12)}</code>)}</p>
        <ul>{preview.files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
        <div className="joint-actions">
          <button type="button" className="primary-button joint-branch-create" disabled={busy || disabled || paused}
            onClick={() => void act('create')}>{t('Branch lokal anlegen')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setPreview(null)}>{t('Abbrechen')}</button>
        </div></> : <>
        {created ? <p className="joint-branch-ready" role="status"><Check aria-hidden="true" size={15} />
          <span>{t.rich(created.alreadyPresent ? '{0} ist bereits lokal vorhanden. Du entscheidest in Git, wann du ihn zusammenführst.'
            : '{0} wurde lokal angelegt. Du entscheidest in Git, wann du ihn zusammenführst.', <code>{created.branch}</code>)}</span></p>
          : <p>{!ready ? status.parts.some(p => (p.branchConsent?.revision ?? 0) > 0 && !p.branchConsent?.granted)
              ? t('Eine Erlaubnis wurde widerrufen. Bereits angelegte Branches bleiben lokal erhalten.')
              : t('Jede Person entscheidet über ihren eigenen Beitrag. Erst danach kann der Owner den gemeinsamen Stand lokal übernehmen.')
            : !status.owner ? t('Der Owner kann den freigegebenen Stand jetzt als lokalen Branch anlegen.')
            : !viewed ? t('Öffne unten den Prüfbericht, um den Projektbranch vorzubereiten.')
            : t('Der Branch bleibt lokal. Du siehst vorab den Zielordner und die Änderungen.')}</p>}
        <div className="joint-actions">
          {mine.map(part => part.branchConsent!.granted
            ? <button type="button" disabled={busy || disabled} className="text-button joint-branch-revoke" key={part.runId}
              onClick={() => void act('revoke', part)}>{t('Branch-Freigabe widerrufen')}{mine.length > 1 && ' · #' + part.cardId.slice(0,6)}</button>
            : <button type="button" disabled={busy || disabled || paused} className="secondary-button small joint-branch-permit"
              key={part.runId} onClick={() => setConfirm(part)}>{t('Beitrag erlauben')}{mine.length > 1 && ' · #' + part.cardId.slice(0,6)}{' …'}</button>)}
          {!created && status.owner && ready && viewed && <button type="button" disabled={busy || disabled || paused}
            className="secondary-button joint-branch-prepare" onClick={() => void act('prepare')}>{t('Branch vorbereiten …')}</button>}
        </div>
      </>}
      {busy && <p role="status">{t('Git-Stand und Freigaben werden abgeglichen …')}</p>}
    </div>
    {ready && names && onPromote && onTransition && !confirm && !preview &&
      <TeamReviewBaseActions status={status} target={target} disabled={disabled || busy} paused={paused}
        created={!!created && viewed} names={names} onTransition={onTransition} onPromote={onPromote} />}
  </section>;
}
