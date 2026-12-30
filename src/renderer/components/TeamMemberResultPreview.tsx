import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Send } from 'lucide-react';
import type { OwnResultDiff } from '../../main/own-result-diff';
import type { TeamMemberResultPreview as Preview } from '../../main/team-member-result-preview';
import type { CardResult } from '../../main/team-member-results';
import type { MemberTransferManifest, MemberTransferReceipt } from '../../main/team-member-transfer-store';
import type { CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
import { coreFailures, coreMessages } from '../core-failures';
import { resultHandover } from '../result-handover-failures';
import { failureText } from '../failure-text';
import { rememberSentResult, sentResult } from '../sent-results';
import { useOwnResultText } from './own-result-language';
import { correctionObstacle, missingTeamAccess, useTeamResultText } from './team-result-language';
import { DiffComparison } from './ReviewDiffPanel';
import { replayText } from './team-replay-language';
import './adoption-bar.css';
import './team-member-result-preview.css';

/** Work in the folder that no commit holds yet. Sending saves exactly what `seen` names. */
type Open = { paths: string[]; more: boolean; seen: string };
type Read = Preview & { open?: Open };
type Step = 'loading' | 'ready' | 'saving' | 'sending' | 'interrupted' | 'moved' | 'outdated' | 'capacity' | 'sent';
// Only the definitive per-run refusal is final. A full inbox or a lost reply can still recover.
const runCapacity = 'The team server has three results of this run already. Let the card run again to send another one.' satisfies keyof typeof resultHandover;

const problems = {
  read: 'Öffne die Karte erneut und prüfe das aktuelle Ergebnis.',
  folder: 'Öffne den Ordner auf dem Gerät, auf dem der Agent gearbeitet hat.',
  save: 'Prüfe die Dateien im Ordner und versuche es erneut.',
  receipt: 'Der Eingang ist noch nicht bestätigt.',
  cancel: 'Der Versand ließ sich nicht verwerfen. Versuche es erneut.',
  permission: 'Prüfe deine Freigaben unter „Team → Mitglieder“.',
} as const;
type Problem = keyof typeof problems | { known: string } | 'session';

/** Only the content scanner's fixed reports take file names. Never interpolate arbitrary IPC or server errors. */
function knownReason(message: string): boolean {
  if (message.length > 1200 || message.includes('{')) return false;
  if (Object.hasOwn(coreFailures, message) || Object.hasOwn(coreMessages, message)) return true;
  const marker = message.indexOf(': ');
  if (marker < 0 || !Object.hasOwn(resultHandover, message.slice(0, marker) + ': {0}')) return false;
  const paths = message.slice(marker + 2).replace(/ \(\+[1-9]\d{0,3}\)$/u, '').split(', ');
  return paths.length <= 3 && paths.every(displayableName);
}

/** The scan checked these names before it reported them. A path outside the project, an invisible character or a key stays hidden all the same. */
function displayableName(path: string): boolean {
  return path.length <= 300 && !/[\\:*?"<>|\p{C}\p{Zl}\p{Zp}\ufffd]/u.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..' && part === part.trim()) &&
    !/(?<![a-z0-9])(?:sk-[\w-]{20}|gh[pousr]_\w{10}|github_pat_|AKIA[A-Z0-9]{12}|BL[CS]?1\.[\w-]{12}|(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}(?![a-z0-9]))/i.test(path);
}

function problem(reason: unknown, fallback: Problem): Problem {
  const message = failureText(reason);
  const obstacle = correctionObstacle(message);
  if (obstacle?.team) return obstacle.text === missingTeamAccess ? 'session' : 'permission';
  if (/not permitted|access denied|permission revoked/i.test(message)) return 'permission';
  if (message === 'The member run belongs to another device.' || /unavailable on this device|unavailable for the saved member/i.test(message)) return 'folder';
  return knownReason(message) ? { known: message } : fallback;
}

/** What stands between a result and its owner, apart from the result itself. */
export interface HandoverRights {
  /** Name of the owner, or `null` when the member of the run owns the team. */
  owner: string | null;
  mayShare: boolean;
  /** The cloud cannot hand results over yet. */
  noPickup: boolean;
  /** A supported cloud project can receive a separate correction from a team member. */
  memberCorrections?: boolean;
  /** A server-supported owner correction uses the same package and receipt as a member transfer. */
  ownerCorrection?: Preview['ownerCorrection'];
  earlierCorrection?: boolean;
  ownerCorrectionPickup?: boolean;
  ownerId?: string;
  /** The timestamp of an earlier receipt absent from a newer, authorized board. */
  missingReceipt?: string;
  /** The shared working copy is available under Members only with local start access. */
  canUseCopy?: boolean;
  correctionBlocker?: 'group' | 'repository' | 'branch' | 'readOnly';
  offline: boolean;
}

/** What the team server knows about a result that arrived there. */
type Received = Pick<CardResult, 'decision' | 'outdated'>;
const deferred = (received?: Received) => received?.decision === null && received.outdated === true;
type Target = Pick<MemberTransferManifest, 'workspaceId' | 'projectId' | 'cardId' | 'runId'>;

function forRun(item: MemberTransferManifest, target: Target) {
  return item.workspaceId === target.workspaceId && item.projectId === target.projectId &&
    item.cardId === target.cardId && item.runId === target.runId && !!item.memberId && !!item.deviceId && !!item.transferId;
}

function confirms(receipt: MemberTransferReceipt, saved: MemberTransferManifest) {
  const item = receipt.manifest;
  return receipt.state === 'quarantined' && !!item && forRun(item, saved) && item.transferId === saved.transferId && item.memberId === saved.memberId &&
    item.deviceId === saved.deviceId && item.bundleSha256 === saved.bundleSha256 && item.headCommit === saved.headCommit &&
    item.baseCommit === saved.baseCommit && Number.isFinite(Date.parse(receipt.receivedAt));
}

function missingReceipt(rights: HandoverRights, sentAt?: string) {
  return (rights.owner !== null || rights.ownerCorrection === 'ready') && rights.memberCorrections && !rights.noPickup && !rights.correctionBlocker &&
    rights.missingReceipt === sentAt ? sentAt : undefined;
}

function earlierMemberRun(rights: HandoverRights, preview?: Read | null) {
  return rights.owner !== null && rights.memberCorrections && !rights.noPickup && !rights.correctionBlocker &&
    (rights.earlierCorrection === true || preview?.earlierCorrection === true);
}

/** Where a sent result is now. */
function SentLine({ owner, received }: { owner: string | null; received?: Received }) {
  const t = useOwnResultText(), r = useTeamResultText(), decision = received?.decision;
  if (deferred(received)) return r('Dein Ergebnis basiert auf einem älteren Teamstand.');
  if (decision === 'declined') return r('{0} hat dein Ergebnis nicht übernommen.', owner ?? t('Owner'));
  return <span className="adoption-done"><Check size={16} aria-hidden />{owner === null ? t('Liegt zum Übernehmen bereit') : decision === 'adopted' ? r('{0} hat dein Ergebnis übernommen.', owner) : t('Ergebnis an {0} gesendet', owner)}</span>;
}

/** The one line on top of the card that says what comes next after an own run. */
export function OwnResultNotice({ runId, rights, received, open, onOpen }: { runId: string; rights: HandoverRights; received?: Received; open: boolean; onOpen: () => void }) {
  const t = useOwnResultText(), label = useTeamResultText(), { owner } = rights;
  const at = sentResult(runId), missing = !received && missingReceipt(rights, at);
  const ownCorrection = owner === null && rights.memberCorrections && rights.ownerCorrection;
  const sent = received || (!missing && at), sendable = (owner !== null || ownCorrection === 'ready') && rights.mayShare && !rights.noPickup && !rights.correctionBlocker && !rights.offline &&
    (!rights.memberCorrections || rights.canUseCopy !== false);
  // The bar of the open result says the rest.
  if (open) return <div className="own-result-notice" role="status"><p>{deferred(received) ? label('Abgleich nötig') : t('Dein Agent ist fertig.')}</p></div>;
  return <div className="own-result-notice" role="status">
    <p>{ownCorrection === 'stale' || (!sent && earlierMemberRun(rights)) ? label('Dein Ergebnis basiert auf einem älteren Teamstand.')
      : sent ? <SentLine owner={owner} received={received} /> : missing ? t('Die frühere Sendung ist nicht mehr verfügbar.')
      : sendable && owner !== null ? t('Dein Agent ist fertig. Sieh dir das Ergebnis an und schick es an {0}.', owner) : t('Dein Agent ist fertig. Sieh dir an, was er geändert hat.')}</p>
    <button type="button" className={sent ? 'text-button' : 'primary-button'} onClick={onOpen}>
      {ownCorrection && sendable && !sent && !missing ? t('Eigene Änderungen für das Team prüfen') : t('Ergebnis ansehen')}</button>
  </div>;
}

interface Props extends Target {
  rights: HandoverRights; received?: CardResult;
  /** The owner's separate approval can use the exact receipt even after the working copy changed. */
  ownerReview?: ReactNode;
  /** Nothing is read before somebody looks. */
  active: boolean; onSent?: () => void; onOpenGroup?: () => void; onOpenMembers?: () => void;
  verifyRenewal?: (missingAt: string) => Promise<boolean>;
  replay?: { memberId: string; compare: () => void };
}

/** No saved transfer or comparison can follow the viewer into another project or card. */
export function TeamMemberResultPreview(props: Props) {
  return <OwnRun key={`${props.workspaceId}:${props.projectId}:${props.cardId}:${props.runId}`} {...props} />;
}

function OwnRun({ workspaceId, projectId, cardId, runId, rights, received, ownerReview, active, onSent, onOpenGroup, onOpenMembers, verifyRenewal, replay }: Props) {
  const compareText = replayText.useText();
  const t = useOwnResultText(), r = useTeamResultText(), { owner } = rights;
  const target = useMemo(() => ({ workspaceId, projectId, cardId, runId }), [workspaceId, projectId, cardId, runId]);
  const [seen, setSeen] = useState(active);
  const [round, setRound] = useState(0);
  const sentAt = sentResult(runId), missing = !received ? missingReceipt(rights, sentAt) : undefined;
  const [step, setStep] = useState<Step>('loading');
  const [reviewAgain, setReviewAgain] = useState<string>();
  const renewing = missing && missing === reviewAgain;
  const [preview, setPreview] = useState<Read | null>(null);
  /** `undefined` while it is read, `null` once it could not be read. */
  const [diff, setDiff] = useState<OwnResultDiff | null>();
  const [pending, setPending] = useState<MemberTransferManifest | null>(null);
  const [error, setError] = useState<Problem>();
  const [previewError, setPreviewError] = useState<Problem>();
  const [checking, setChecking] = useState(false);
  const [receiptRound, setReceiptRound] = useState(0);
  const [receiptRequest, requestReceipt] = useState<MemberTransferManifest>();
  const working = useRef(false);
  const ownCorrection = owner === null && rights.memberCorrections && !rights.noPickup ? rights.ownerCorrection : undefined;
  const correction = (owner !== null || !!ownCorrection) && rights.memberCorrections && !rights.noPickup;
  const reviewing = !!ownerReview && !!received;
  // A receipt alone identifies a submitted packet, never a working copy on this computer.
  const reader = !reviewing || deferred(received) ? replay?.memberId : undefined;
  const earlier = earlierMemberRun(rights, preview);
  const stale = earlier || (!!ownCorrection && (ownCorrection === 'stale' || preview?.ownerCorrection === 'stale'));
  const ownerReady = ownCorrection === 'ready' && preview?.ownerCorrection === 'ready';
  const permitted = !rights.offline && !rights.noPickup && rights.mayShare && !rights.correctionBlocker &&
    (!correction || rights.canUseCopy !== false);
  const blocked = [error, previewError].find(issue => issue === 'session' || issue === 'permission');
  const canSend = step !== 'capacity' && !earlier && !blocked && !received && (!ownCorrection || ownerReady) && permitted && (!sentAt || !!renewing);
  const review = correction ? preview?.fileReview : undefined;
  const changed = review?.state === 'changed' ? review : undefined;
  const [approved, setApproved] = useState<string>();
  const matches = preview && diff && diff.cardId === cardId && diff.runId === runId &&
    diff.baseCommit === preview.baseCommit && diff.headCommit === preview.headCommit &&
    diff.open === (preview.open?.seen ?? null);
  const reviewKey = active && canSend && changed && matches && diff && preview?.eligibleForContentReview &&
    (!pending || (!diff.open && pending.headCommit === diff.headCommit && pending.baseCommit === diff.baseCommit))
    ? JSON.stringify([owner, changed.token, diff.fingerprint, pending?.transferId]) : undefined;
  const accepted = !!reviewKey && approved === reviewKey;
  const confirmation = accepted && changed ? { confirmedFileSet: changed.token } : {};
  // This consent belongs only to a new transfer of the files shown here. A saved package cannot acquire it.
  const offerSharing = owner !== null && correction && !rights.ownerCorrection && rights.ownerCorrectionPickup === true;
  const [shareConsent, setShareConsent] = useState<string>();
  const shareKey = offerSharing && active && canSend && !pending && step === 'ready' && matches && diff &&
    diff.files.length > 0 && preview?.eligibleForContentReview && (!review || changed)
    ? JSON.stringify([rights.ownerId, owner, preview.baseCommit, preview.headCommit, diff.fingerprint, diff.open, changed?.token]) : undefined;
  const allowOwnerShare = !!shareKey && shareConsent === shareKey;
  useLayoutEffect(() => { setShareConsent(undefined); }, [shareKey]);
  const destination = useMemo(() => ({ owner, ownerId: rights.ownerId, correction, offerSharing, canSend, active }),
    [owner, rights.ownerId, correction, offerSharing, canSend, active]);
  const mayDeliver = useRef<typeof destination | null>(null);
  const notifySent = useRef(onSent);
  useLayoutEffect(() => { notifySent.current = onSent; }, [onSent]);
  useLayoutEffect(() => {
    mayDeliver.current = canSend && active ? destination : null;
    return () => { mayDeliver.current = null; };
  }, [canSend, active, destination]);
  useLayoutEffect(() => { setApproved(undefined); }, [reviewKey]);
  useEffect(() => { if (active) setSeen(true); }, [active]);

  useEffect(() => {
    if (!seen) return;
    let current = true;
    // A missing working copy must not hide a saved transfer or prevent local cancellation.
    void window.studio.pendingTeamMemberResultShare(target).then(saved => {
      if (!current) return;
      if (saved && !forRun(saved, target)) throw Error();
      setPending(saved);
      setStep(saved ? 'interrupted' : sentResult(runId) && !reviewAgain ? 'sent' : 'ready');
    }).catch((reason: unknown) => { if (current) setError(problem(reason, 'read')); });
    // A server receipt is sufficient to open the review. An old local folder must not pre-empt it.
    if (!reviewing || reader) void window.studio.previewTeamMemberResult(reader ? { ...target, expectedMemberId: reader } : target).then(read => {
      if (!current) return;
      if (read.runId !== runId || read.cardId !== cardId) throw new Error('This member result is unavailable on this device.');
      setPreview(read);
    }).catch((reason: unknown) => { if (current) setPreviewError(problem(reason, 'read')); });
    return () => { current = false; };
  }, [seen, target, runId, cardId, round, reviewAgain, reviewing, reader]);

  // A board update can arrive even if the upload response was lost. Only reconcile
  // that exact transfer. Neither the saved package nor a new one is sent here.
  const interrupted = step === 'interrupted' || step === 'outdated' || step === 'capacity';
  const checkAt = seen && permitted && interrupted && pending && received && forRun(pending, target) &&
    pending.transferId === received.transferId && pending.runId === received.runId && pending.memberId === received.memberId
    ? received.receivedAt : undefined;
  // A missing working copy still permits a deliberate receipt lookup for this exact outbox entry.
  const canCheckOnly = !!pending && active && permitted && !blocked && correction && (stale || (!preview && !!previewError)) &&
    !received && !sentAt && step === 'interrupted';
  const checkOnly = canCheckOnly && pending === receiptRequest;
  useEffect(() => {
    if (!pending || (!checkAt && !checkOnly)) { setChecking(false); requestReceipt(undefined); return; }
    let current = true;
    setChecking(true); setError(undefined);
    void window.studio.checkTeamMemberResultShareReceipt({ ...target, transferId: pending.transferId }).then(receipt => {
      if (!current) return;
      if (!receipt || !confirms(receipt, pending) || (checkAt && receipt.receivedAt !== checkAt)) { setError('receipt'); return; }
      rememberSentResult(target.runId, receipt.receivedAt);
      setPending(null); setStep('sent'); notifySent.current?.();
    }).catch((reason: unknown) => {
      if (current) setError(problem(reason, 'receipt'));
    }).finally(() => { if (current) { setChecking(false); requestReceipt(undefined); } });
    return () => { current = false; };
  }, [target, pending, checkAt, checkOnly, receiptRound]);

  const source = useMemo(() => ({
    read: (view: CardDiffView) => window.studio.previewOwnResultDiff({ ...target, view }),
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandOwnResultDiff({ ...target, ...input }),
  // Another round is another source, so the comparison reads again as well.
  }), [target, round]);
  const again = () => { setStep('loading'); setError(undefined); setPreviewError(undefined); setPreview(null); setDiff(undefined); setRound(value => value + 1); };

  async function act(work: () => Promise<void>, otherwise: Step) {
    if (working.current) return;
    working.current = true; setError(undefined);
    try { await work(); } catch (reason) {
      const text = failureText(reason);
      if (/changed after inspection/.test(text)) setStep('moved');
      else { setStep(otherwise); setError(problem(reason, otherwise === 'ready' ? 'save' : 'cancel')); }
    } finally { working.current = false; }
  }
  async function deliver(manifest: MemberTransferManifest, allowSharing = false) {
    // Saving takes time. A change to the card or its permissions can arrive in between.
    if (mayDeliver.current !== destination || !forRun(manifest, target)) { setStep('interrupted'); return; }
    setStep('sending');
    // Asks for a receipt first, so a package that already arrived is not sent again.
    let receipt: MemberTransferReceipt;
    try {
      receipt = await window.studio.sendTeamMemberResultShare({ ...target, transferId: manifest.transferId, ...confirmation,
        ...(allowSharing && { allowOwnerShare: true as const }) });
    } catch (reason) {
      const reasonText = failureText(reason);
      if (reasonText === runCapacity) setStep('capacity');
      else if (/changed after inspection/.test(reasonText)) setStep('moved');
      else if (/changed after packaging/.test(reasonText)) setStep('outdated');
      else { setStep('interrupted'); setError(problem(reason, 'receipt')); }
      return;
    }
    if (!receipt || !confirms(receipt, manifest)) { setStep('interrupted'); setError('receipt'); return; }
    rememberSentResult(runId, receipt.receivedAt);
    setPending(null); setStep('sent'); onSent?.();
  }
  const send = (shown: OwnResultDiff) => void act(async () => {
    if (mayDeliver.current !== destination || (review && !accepted)) return;
    setApproved(undefined);
    setShareConsent(undefined);
    setStep('saving');
    if (renewing) {
      // Never reuse a pending package for a new handover. The owner may also have
      // received another transfer while the member was reading the comparison.
      const saved = await window.studio.pendingTeamMemberResultShare(target);
      if (saved && !forRun(saved, target)) throw Error();
      if (saved) { setPending(saved); setStep('interrupted'); return; }
      if (!await verifyRenewal?.(missing) || mayDeliver.current !== destination || sentResult(runId) !== missing) {
        setStep('moved'); return;
      }
    }
    const wanted = { ...target, ...confirmation, confirmedHeadCommit: shown.headCommit, ...(shown.open && { confirmedOpen: shown.open }) };
    const manifest = await window.studio.prepareTeamMemberResultShare(wanted);
    if (!forRun(manifest, target)) throw Error();
    setPending(manifest);
    // From here on there is a package, so another try has to send this one.
    await deliver(manifest, allowOwnerShare);
  }, 'ready');
  const retry = (manifest: MemberTransferManifest) => void act(() => {
    setApproved(undefined);
    return deliver(manifest);
  }, 'interrupted');
  const discard = (manifest: MemberTransferManifest) => void act(async () => {
    if (checking || !forRun(manifest, target)) return;
    await window.studio.cancelTeamMemberResultShare({ ...target, transferId: manifest.transferId });
    setPending(null);
    if (step === 'capacity') return;
    setReviewAgain(missing); again();
  }, step);

  if (!seen) return null;
  const outdatedReceipt = deferred(received) && received?.runId === runId && received?.memberId === reader;
  const compare = replay && reader && active && permitted && correction && rights.canUseCopy && !error && !previewError && !checking && !pending &&
    (step === 'ready' || step === 'sent') && (outdatedReceipt || (stale && !received && !sentAt)) && preview?.eligibleForContentReview &&
    !preview.fileReview && !preview.pathsTruncated && !!preview.changedPaths?.length &&
    <button type="button" className="secondary-button" onClick={replay.compare}>{compareText('Auf neuem Stand vergleichen')}</button>;
  const comparisonNote = compare && compareText('Vergleiche deinen Beitrag mit dem aktuellen Teamstand. Deine bisherige Kopie bleibt unverändert.');
  if (reviewing && (step !== 'loading' || error) && !checkAt) return <>{ownerReview}
    {compare && <div className="adoption-bar"><p>{comparisonNote}</p><span className="adoption-buttons">{compare}</span></div>}</>;
  const message = error ?? previewError;
  const explain = (reason: unknown) => {
    const detail = failureText(reason);
    return knownReason(detail) ? t.message(detail) : t(problems.read);
  };
  const sent = received || (!missing && (sentAt || step === 'sent'));
  const cancel = pending && interrupted && step !== 'capacity' && !checking && <button type="button" className="text-button"
    title={t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.')}
    onClick={() => discard(pending)}>{t('Abbrechen')}</button>;
  const nothing = !!diff && !diff.files.length;
  const blockers = preview && !preview.eligibleForContentReview ? preview.blockers : [];
  let text: ReactNode, note: ReactNode, buttons: ReactNode;
  let showReview = false;
  const primary = (label: string, onClick?: () => void) => <button type="button" className="primary-button" disabled={!onClick} onClick={onClick}><Send size={15} aria-hidden />{label}</button>;
  const reviewedButton = (label: string, press: () => void) => {
    if (!changed) return primary(label, press);
    if (!reviewKey) return <button type="button" className="secondary-button" onClick={again}>{t('Neu laden')}</button>;
    showReview = true;
    return primary(label, accepted ? press : undefined);
  };
  const sendLabel = ownCorrection ? diff?.open ? t('Sichern und zur Prüfung übertragen') : t('Zur Prüfung übertragen')
    : owner === null ? t('Zum Übernehmen bereitlegen')
    : renewing ? diff?.open ? t('Sichern und erneut an {0} senden', owner) : t('Erneut an {0} senden', owner)
    : correction && diff?.open ? t('Sichern und an {0} senden', owner) : t('An {0} senden', owner);
  if (blocked) {
    text = blocked === 'session' ? r(missingTeamAccess) : t(problems.permission);
    buttons = <>
      {onOpenMembers && <button type="button" className="secondary-button" onClick={onOpenMembers}>{r('Team öffnen')}</button>}
      {!rights.offline && !checking && <button type="button" className="text-button" onClick={() => {
        if (working.current) return;
        // A matching board entry only needs a receipt. Never send or discard the package here.
        if (checkAt && !previewError) setReceiptRound(value => value + 1);
        else { setReviewAgain(undefined); again(); }
      }}>{t('Erneut prüfen')}</button>}
      {permitted && cancel}
    </>;
  } else if (step === 'capacity' && !checkAt) {
    text = t.message(runCapacity);
    note = pending ? t('Du entfernst nur das Paket aus dem Postausgang. Deine Dateien und die bisherigen Teamergebnisse bleiben erhalten.')
      : t('Versand lokal verworfen. Deine Dateien und die bisherigen Teamergebnisse bleiben erhalten.');
    buttons = pending && !checking && <button type="button" className="text-button"
      onClick={() => discard(pending)}>{t('Versand lokal verwerfen')}</button>;
  } else if (deferred(received)) {
    text = r('Dein Ergebnis basiert auf einem älteren Teamstand.');
    note = comparisonNote || r('Du kannst dieses Paket nicht erneut senden. Klärt im Kartengespräch, ob ein neuer Lauf nötig ist. Mit Startfreigabe siehst du den aktuellen Stand unter „Team → Mitglieder“.');
    // A matching receipt may still need local reconciliation. It is never a reason to resend the old work.
    buttons = <>{compare}{!checking && checkAt && <button type="button" className="text-button"
      onClick={() => setReceiptRound(value => value + 1)}>{t('Erneut prüfen')}</button>}{permitted && cancel}</>;
  } else if (pending && interrupted && sent && permitted) {
    text = checking ? t('Das Ergebnis wird gelesen …') : t('Das Senden wurde unterbrochen.');
    if (!checking && !error) note = t('Der Eingang ist noch nicht bestätigt.');
    buttons = <>{!checking && checkAt && <button type="button" className="primary-button"
      onClick={() => setReceiptRound(value => value + 1)}>{t('Erneut prüfen')}</button>}{cancel}</>;
  } else if (!pending && step !== 'loading' && sent) {
    text = <SentLine owner={owner} received={received} />;
    if (owner === null) note = t('Du findest es im Team unter „Entscheidungen“.');
    else if (received?.decision === 'declined') note = r('Frag im Gespräch der Karte nach oder lass die Karte noch einmal laufen.');
    else if (correction && !rights.correctionBlocker) {
      const next = rights.canUseCopy === false ? t('Bitte {0} um die Startfreigabe für eine eigene Arbeitskopie.', owner)
        : t('Nach der Teamfreigabe siehst du unter „Team → Mitglieder“, ob „Getrennte Kopie wählen …“ auf diesem Gerät verfügbar ist.');
      note = <>{received?.decision !== 'adopted' && <>{t('{0} prüft die Fassung.', owner)}{' '}</>}
        {t('Bisherige Freigaben müssen eventuell erneuert werden.')}{' '}{next}</>;
      if (received?.decision === 'adopted' && onOpenMembers && !rights.offline && rights.canUseCopy !== false)
        buttons = <button type="button" className="secondary-button" onClick={onOpenMembers}>{t('Zu den Mitgliedern')}</button>;
    } else if (received?.decision !== 'adopted') note = t('{0} kann es jetzt ansehen und übernehmen.', owner);
  } else if (rights.noPickup) {
    text = t('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.');
    note = t('Dein Ergebnis bleibt auf diesem Gerät.');
  } else if (step === 'saving') {
    text = diff?.open ? t('Dateien werden auf diesem Gerät gesichert …') : t('Dateien werden für den Versand vorbereitet …');
    buttons = primary(sendLabel);
  } else if (step === 'sending') {
    text = t('Ergebnis wird gesendet …'); buttons = primary(sendLabel);
  } else if (rights.offline && !earlier) {
    text = t('Senden geht wieder, sobald der Teamserver erreichbar ist.');
  } else if (!rights.mayShare && !earlier) {
    text = t('Du darfst hier noch keine Ergebnisse senden.');
    if (owner !== null) note = t('{0} kann es dir unter „Team → Mitglieder“ erlauben.', owner);
  } else if (stale) {
    text = r('Dein Ergebnis basiert auf einem älteren Teamstand.');
    note = comparisonNote || (earlier ? t('Sichere deine Änderungen aus dem Ordner dieses Laufs. Branchloom überträgt sie nicht automatisch. Mit Startfreigabe findest du den aktuellen Stand zum Abgleichen unter „Team → Mitglieder“.')
      : t('Öffne unter „Team → Mitglieder“ den aktuellen Projektstand. Starte die Karte dann erneut. Die bisherigen Dateien bleiben im Ordner dieses Laufs.'));
    buttons = <>
      {compare}
      {onOpenMembers && (!earlier || (!rights.offline && rights.canUseCopy !== false)) && <button type="button" className="secondary-button" onClick={onOpenMembers}>{r('Team öffnen')}</button>}
      {canCheckOnly && !checking && <button type="button" className="text-button" onClick={() => requestReceipt(pending)}>{t('Eingang prüfen')}</button>}
      {permitted && cancel}
    </>;
  } else if (rights.correctionBlocker === 'group') {
    text = t('Prüft diese Änderung zusammen mit den anderen Karten der Gruppe.');
    if (onOpenGroup) buttons = <button type="button" className="secondary-button" onClick={onOpenGroup}>{t('Zur gemeinsamen Prüfung')}</button>;
  } else if (rights.correctionBlocker === 'repository') {
    text = t('Stimmt diese Änderung im verknüpften Repository ab.');
  } else if (rights.correctionBlocker === 'branch') {
    text = t('Diese Karte hat einen eigenen Branch. Prüft die Änderungen dort.');
  } else if (rights.correctionBlocker === 'readOnly') {
    text = t('Dieser Lauf durfte nur lesen. Teile seine Hinweise im Kartengespräch.');
  } else if (correction && rights.canUseCopy === false) {
    text = t('Du darfst hier noch keine Ergebnisse senden.');
    note = owner === null ? t(problems.permission) : t('Bitte {0} um die Startfreigabe für eine eigene Arbeitskopie.', owner);
  } else if (step === 'loading') {
    text = message ? null : t('Das Ergebnis wird gelesen …');
  } else if (ownCorrection && (ownCorrection !== 'ready' || (preview && !ownerReady))) {
    text = t('Prüfe unter „Team → Mitglieder“, ob der aktuelle Projektstand auf diesem Gerät bereit ist.');
    buttons = <>
      {onOpenMembers && <button type="button" className="secondary-button" onClick={onOpenMembers}>{r('Team öffnen')}</button>}
      <button type="button" className="text-button" onClick={again}>{t('Neu laden')}</button>{cancel}
    </>;
  } else if (missing && (!renewing || (step === 'interrupted' && pending))) {
    text = t('Die frühere Sendung ist nicht mehr verfügbar.');
    if (pending) {
      note = t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.');
      buttons = <button type="button" className="primary-button" onClick={() => discard(pending)}>{t('Verwerfen und neu prüfen')}</button>;
    } else if (verifyRenewal) {
      note = t('Die neue Fassung wird separat geprüft.');
      buttons = <button type="button" className="primary-button" onClick={() => { setReviewAgain(missing); again(); }}>{t('Erneut prüfen')}</button>;
    }
  } else if (step === 'interrupted' && pending && correction && (!preview || (changed && diff === undefined))) {
    // The local outbox can load before the file review. Never offer an upload on that evidence alone.
    text = !previewError || checking ? t('Das Ergebnis wird gelesen …') : t('Das Senden wurde unterbrochen.');
    buttons = <>{!checking && previewError && <>
      {canCheckOnly && <button type="button" className="secondary-button" onClick={() => requestReceipt(pending)}>{t('Eingang prüfen')}</button>}
      <button type="button" className="text-button" onClick={again}>{t('Neu laden')}</button>
    </>}{cancel}</>;
  } else if (review?.state === 'hidden') {
    text = t('Für die Dateiliste fehlt der Lesezugriff. Prüfe deine Rechte unter „Team → Mitglieder“.');
    buttons = <>{onOpenMembers && <button type="button" className="secondary-button" onClick={onOpenMembers}>{r('Team öffnen')}</button>}{cancel}</>;
  } else if (review?.state === 'none' || (review?.state === 'empty' && nothing)) {
    text = review.state === 'none' ? t('Dieser Lauf hat keine Dateiänderungen gemeldet.') : t('Von den gemeldeten Änderungen ist nichts mehr übrig.');
    note = t('Starte für weitere Änderungen einen neuen Lauf auf der Karte.');
    buttons = cancel;
  } else if (step === 'outdated' && pending) {
    text = t('Die Dateien haben sich seit dem Sichern geändert.');
    note = t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.');
    buttons = <button type="button" className="primary-button" onClick={() => discard(pending)}>{t('Verwerfen und neu prüfen')}</button>;
  } else if (step === 'interrupted' && pending) {
    text = t('Das Senden wurde unterbrochen.');
    note = changed && !reviewKey ? t('Lade den Stand neu und prüfe die Dateiliste vor dem Senden.')
      : offerSharing ? t('Ein neuer Versuch prüft den Eingang und sendet bei Bedarf ohne Erlaubnis zur Weitergabe. Willst du sie erteilen? Brich nur ab und sende neu, wenn das Paket sicher nicht angekommen ist.')
      : t('Ein neuer Versuch sendet genau dieses Ergebnis, auch wenn es schon angekommen ist, nur einmal.');
    buttons = <>{review && review.state !== 'changed'
      ? <button type="button" className="secondary-button" onClick={again}>{t('Neu laden')}</button>
      : reviewedButton(t('Nochmal versuchen'), () => retry(pending))}{cancel}</>;
  } else if (step === 'moved' || ((changed || ownCorrection) && preview && diff && !matches)) {
    text = t('Seit du das Ergebnis geöffnet hast, hat sich etwas geändert. Sieh es dir noch einmal an.');
    buttons = <button type="button" className="primary-button" onClick={again}>{t('Neu laden')}</button>;
  } else if (nothing) text = t('Dein Agent hat nichts geändert.');
  else if (preview && !preview.eligibleForContentReview) text = t('So lässt sich das Ergebnis noch nicht senden.');
  else if (step === 'ready' && preview && diff) {
    text = ownCorrection ? t('Prüfe die Dateien für dein Team. Nach der Übertragung gibst du die Fassung separat frei.')
      : owner === null ? t('Passt alles? Dann leg es zum Übernehmen bereit.')
      : correction ? t('Prüfe, welche Dateien du an {0} sendest.', owner) : t('Passt alles? Dann geht das Ergebnis jetzt an {0}.', owner);
    if (preview.open) note = preview.open.more ? t('Mehr als {0} Dateien sind noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length) : t('{0} {0|Datei ist|Dateien sind} noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length);
    buttons = reviewedButton(sendLabel, () => send(diff));
  } else text = message || diff === null ? null : t('Das Ergebnis wird gelesen …');

  const folder = !blocked && (step === 'capacity' || stale || (step !== 'interrupted' && preview)) && <button type="button" className="text-button" onClick={() => void window.studio.openTeamMemberWorktree(target)
    .then(path => { if (!path) setError('folder'); }).catch((reason: unknown) => setError(problem(reason, 'folder')))}>{t('Ordner dieses Laufs öffnen')}</button>;
  return <section className="card-changes own-result" aria-label={t('Dein Ergebnis')}>
    {shareKey && owner !== null && <div className="adoption-more">
      <label><input type="checkbox" checked={allowOwnerShare} onChange={event => setShareConsent(event.currentTarget.checked ? shareKey : undefined)} />{' '}
        {t('Nach der Freigabe darf {0} dieses Paket einzeln mit Teammitgliedern mit Startrecht teilen.', owner)}</label>
      <p>{t('Enthalten sind die Änderungen seit dem letzten Teamstand und die Commit-Daten, etwa Name, E-Mail und Nachricht.')}</p>
    </div>}
    <div className="adoption-bar" data-step={deferred(received) ? 'deferred' : !blocked && received && !pending && step !== 'loading' ? 'sent' : step}>
      <p role={blocked || (step === 'capacity' && pending && !message) ? 'alert' : 'status'}>{text}{note && <small>{note}</small>}</p>
      <span className="adoption-buttons"
        onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}
        onClickCapture={event => { if (event.detail > 1) event.stopPropagation(); }}>
        {folder}{correction && step === 'ready' && !blocked && !sent && !pending &&
        (error || (preview && !preview.eligibleForContentReview)) && <button type="button" className="text-button" onClick={again}>{t('Neu laden')}</button>}
        {buttons}{!permitted && cancel}</span>
    </div>
    {!blocked && message && message !== 'session' && <p className="inline-error" role="alert">{typeof message === 'string' ? t(problems[message]) : t.message(message.known)}</p>}
    {showReview && changed && preview && <div className="adoption-more">
      <strong>{t('Dateiliste seit Laufende geändert')}</strong>{' · '}{t('Gemeldet {0} · Jetzt {1}', changed.before, preview.changedPaths.length)}
      <pre tabIndex={0} style={{ maxHeight: '9rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{[
        ...changed.added.map(path => '+ ' + (displayableName(path) ? path : t('Dateiname ausgeblendet'))),
        ...changed.removed.map(path => '− ' + (displayableName(path) ? path : t('Dateiname ausgeblendet'))),
      ].join('\n')}</pre>
      <p>{t('Im Vergleich hinzugekommen (+) oder entfallen (−). Gespeicherte Zwischenstände werden ebenfalls geprüft und mitgesendet.')}</p>
      <label><input type="checkbox" checked={accepted} onChange={event => setApproved(event.currentTarget.checked ? reviewKey : undefined)} />{' '}
        {t('Ich habe die neue Dateiliste geprüft.')}</label>
    </div>}
    {!blocked && correction && step === 'ready' && error && typeof error === 'object' && preview && preview.commitCount > 0 &&
      (error.known.includes('commit message or identity') || Object.hasOwn(resultHandover, error.known.split(': ')[0] + ': {0}')) &&
      <p className="adoption-more">{t('Liegt die Sperre in einem älteren gespeicherten Stand, reicht Löschen allein nicht. Starte die Karte vom freigegebenen Teamstand neu.')}</p>}
    {!blocked && !nothing && blockers.length > 0 && step === 'ready' && <ul className="own-result-blockers">{blockers.map(blocker => <li key={blocker}>{explain(blocker)}</li>)}</ul>}
    {!blocked && preview && <DiffComparison title={changed ? t('Aktueller Vergleich mit dem Startstand') : t('Was dein Agent geändert hat')} hint="" source={source} scopes={[]} onShown={setDiff}
      describe={() => ({ summary: '', warning: null, empty: t('Dein Agent hat nichts geändert.') })} explain={explain} />}
  </section>;
}
