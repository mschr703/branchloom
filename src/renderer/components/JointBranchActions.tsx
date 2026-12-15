import { useLayoutEffect, useRef, useState } from 'react';
import { Check, GitBranch } from 'lucide-react';
import type { JointOverview, JointPart, JointScope, JointBranchCreated, JointBranchPreview } from '../../shared/team-joint-result';
import { TeamReviewBaseActions, type ReviewTransition, type PromoteReview } from './TeamReviewBaseActions';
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

  return <section className="joint-branch" aria-label="Lokaler Projektbranch">
    <div className="joint-branch-heading"><GitBranch size={16} aria-hidden="true" />
      <strong>Als Projektbranch übernehmen</strong>
      <span>{granted} von {status.parts.length} freigegeben</span></div>
    <div tabIndex={-1} ref={anchor}>
      {confirm ? <>
        <p>Darf der Owner deinen Beitrag aus Karte #{confirm.cardId.slice(0, 6)} im geprüften Stand <code>{commit.slice(0, 12)}</code> dauerhaft
          als lokalen Git-Branch speichern? Eine bereits erstellte Kopie bleibt nach Widerruf bestehen.</p>
        <div className="joint-actions">
          <button type="button" className="secondary-button joint-branch-confirm-permit"
            disabled={busy || disabled || paused} onClick={() => void act('permit', confirm)}>Diesen Stand erlauben</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(null)}>Abbrechen</button>
        </div></> : preview ? <>
        <p>Neuer Branch <code>{preview.branch}</code> in <bdi>{preview.directory}</bdi></p>
        <p>Von <code>{preview.baseCommit.slice(0, 12)}</code> auf <code>{preview.commit.slice(0, 12)}</code>.
          Dein aktiver Branch und deine Dateien bleiben unverändert. Kein Push.</p>
        <ul>{preview.files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
        <div className="joint-actions">
          <button type="button" className="primary-button joint-branch-create" disabled={busy || disabled || paused}
            onClick={() => void act('create')}>Branch lokal anlegen</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setPreview(null)}>Abbrechen</button>
        </div></> : <>
        {created ? <p className="joint-branch-ready" role="status"><Check aria-hidden="true" size={15} />
          <code>{created.branch}</code> {created.alreadyPresent ? 'ist bereits lokal vorhanden.' : 'wurde lokal angelegt.'}
          {' '}Du entscheidest in Git, wann du ihn zusammenführst.</p>
          : <p>{!ready ? status.parts.some(p => (p.branchConsent?.revision ?? 0) > 0 && !p.branchConsent?.granted)
              ? 'Eine Erlaubnis wurde widerrufen. Bereits angelegte Branches bleiben lokal erhalten.'
              : 'Jede Person entscheidet über ihren eigenen Beitrag. Erst danach kann der Owner den gemeinsamen Stand lokal übernehmen.'
            : !status.owner ? 'Der Owner kann den freigegebenen Stand jetzt als lokalen Branch anlegen.'
            : !viewed ? 'Öffne unten den Prüfbericht, um den Projektbranch vorzubereiten.'
            : 'Der Branch bleibt lokal. Du siehst vorab den Zielordner und die Änderungen.'}</p>}
        <div className="joint-actions">
          {mine.map(part => part.branchConsent!.granted
            ? <button type="button" disabled={busy || disabled} className="text-button joint-branch-revoke" key={part.runId}
              onClick={() => void act('revoke', part)}>Branch-Freigabe widerrufen{mine.length > 1 && ' · #' + part.cardId.slice(0,6)}</button>
            : <button type="button" disabled={busy || disabled || paused} className="secondary-button small joint-branch-permit"
              key={part.runId} onClick={() => setConfirm(part)}>Beitrag erlauben{mine.length > 1 && ' · #' + part.cardId.slice(0,6)} …</button>)}
          {!created && status.owner && ready && viewed && <button type="button" disabled={busy || disabled || paused}
            className="secondary-button joint-branch-prepare" onClick={() => void act('prepare')}>Branch vorbereiten …</button>}
        </div>
      </>}
      {busy && <p role="status">Git-Stand und Freigaben werden abgeglichen …</p>}
    </div>
    {ready && names && onPromote && onTransition && !confirm && !preview &&
      <TeamReviewBaseActions status={status} target={target} disabled={disabled || busy} paused={paused}
        created={!!created && viewed} names={names} onTransition={onTransition} onPromote={onPromote} />}
  </section>;
}
