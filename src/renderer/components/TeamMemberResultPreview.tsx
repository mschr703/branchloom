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
import { useTeamResultText } from './team-result-language';
import { DiffComparison } from './ReviewDiffPanel';
import './adoption-bar.css';
import './team-member-result-preview.css';

/** Work in the folder that no commit holds yet. Sending saves exactly what `seen` names. */
type Open = { paths: string[]; more: boolean; seen: string };
type Read = Preview & { open?: Open };
type Step = 'loading' | 'ready' | 'saving' | 'sending' | 'interrupted' | 'moved' | 'outdated' | 'sent';

const problems = {
  read: 'Öffne die Karte erneut und prüfe das aktuelle Ergebnis.',
  folder: 'Öffne den Ordner auf dem Gerät, auf dem der Agent gearbeitet hat.',
  save: 'Prüfe die Dateien im Ordner und versuche es erneut.',
  receipt: 'Der Eingang ist noch nicht bestätigt.',
  cancel: 'Der Versand ließ sich nicht verwerfen. Versuche es erneut.',
  permission: 'Prüfe deine Freigaben unter „Team → Mitglieder“.',
} as const;
type Problem = keyof typeof problems | { known: string };

/** Only the content scanner's fixed reports take file names. Never interpolate arbitrary IPC or server errors. */
function knownReason(message: string): boolean {
  if (message.length > 1200 || message.includes('{')) return false;
  if (Object.hasOwn(coreFailures, message) || Object.hasOwn(coreMessages, message)) return true;
  const marker = message.indexOf(': ');
  if (marker < 0 || !Object.hasOwn(resultHandover, message.slice(0, marker) + ': {0}')) return false;
  const paths = message.slice(marker + 2).replace(/ \(\+[1-9]\d{0,3}\)$/u, '').split(', ');
  return paths.length <= 3 && paths.every(path =>
    path.length <= 300 && path.split('/').every(part =>
      part !== '.' && part !== '..' && part === part.trim() && /^[\p{L}\p{M}\p{N}_.() +~-]+$/u.test(part)) &&
    !/(?:BL[CS]?1\.|(?:[a-z0-9]{4}-){3}[a-z0-9]{4}|(?:^|[/._ -])sk-|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{12}|eyJ[A-Z0-9]{6}|[a-z0-9]{30}|(?:token|secret|bearer|password|api[_-]?key|invite)[ _-])/i.test(path));
}

function problem(reason: unknown, fallback: Problem): Problem {
  const message = failureText(reason);
  if (/not permitted|access denied|permission revoked/i.test(message)) return 'permission';
  if (/unavailable on this device|unavailable for the saved member/i.test(message)) return 'folder';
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
  /** The timestamp of an earlier receipt absent from a newer, authorized board. */
  missingReceipt?: string;
  /** The shared working copy is available under Members only with local start access. */
  canUseCopy?: boolean;
  correctionBlocker?: 'group' | 'repository' | 'branch' | 'readOnly';
  offline: boolean;
}

/** What the team server knows about a result that arrived there. */
type Received = Pick<CardResult, 'decision'>;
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
  return rights.owner !== null && rights.memberCorrections && !rights.noPickup && !rights.correctionBlocker &&
    rights.missingReceipt === sentAt ? sentAt : undefined;
}
/** Where a sent result is now. */
function SentLine({ owner, received }: { owner: string | null; received?: Received }) {
  const t = useOwnResultText(), r = useTeamResultText(), decision = received?.decision;
  if (decision === 'declined') return r('{0} hat dein Ergebnis nicht übernommen.', owner ?? t('Owner'));
  return <span className="adoption-done"><Check size={16} aria-hidden />{owner === null ? t('Liegt zum Übernehmen bereit') : decision === 'adopted' ? r('{0} hat dein Ergebnis übernommen.', owner) : t('Ergebnis an {0} gesendet', owner)}</span>;
}

/** The one line on top of the card that says what comes next after an own run. */
export function OwnResultNotice({ runId, rights, received, open, onOpen }: { runId: string; rights: HandoverRights; received?: Received; open: boolean; onOpen: () => void }) {
  const t = useOwnResultText(), { owner } = rights;
  const at = sentResult(runId), missing = !received && missingReceipt(rights, at);
  const sent = received || (!missing && at), sendable = owner !== null && rights.mayShare && !rights.noPickup && !rights.correctionBlocker && !rights.offline &&
    (!rights.memberCorrections || rights.canUseCopy !== false);
  // The bar of the open result says the rest.
  if (open) return <div className="own-result-notice" role="status"><p>{t('Dein Agent ist fertig.')}</p></div>;
  return <div className="own-result-notice" role="status">
    <p>{sent ? <SentLine owner={owner} received={received} /> : missing ? t('Die frühere Sendung ist nicht mehr verfügbar.')
      : sendable ? t('Dein Agent ist fertig. Sieh dir das Ergebnis an und schick es an {0}.', owner) : t('Dein Agent ist fertig. Sieh dir an, was er geändert hat.')}</p>
    <button type="button" className={sent ? 'text-button' : 'primary-button'} onClick={onOpen}>{t('Ergebnis ansehen')}</button>
  </div>;
}

interface Props extends Target {
  rights: HandoverRights; received?: CardResult;
  /** Nothing is read before somebody looks. */
  active: boolean; onSent?: () => void; onOpenGroup?: () => void; onOpenMembers?: () => void;
  verifyRenewal?: (missingAt: string) => Promise<boolean>;
}

/** No saved transfer or comparison can follow the viewer into another project or card. */
export function TeamMemberResultPreview(props: Props) {
  return <OwnRun key={`${props.workspaceId}:${props.projectId}:${props.cardId}:${props.runId}`} {...props} />;
}

function OwnRun({ workspaceId, projectId, cardId, runId, rights, received, active, onSent, onOpenGroup, onOpenMembers, verifyRenewal }: Props) {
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
  const working = useRef(false);
  const correction = owner !== null && rights.memberCorrections && !rights.noPickup;
  const permitted = !rights.offline && !rights.noPickup && rights.mayShare && !rights.correctionBlocker &&
    (!correction || rights.canUseCopy !== false);
  const canSend = !received && permitted && (!sentAt || !!renewing);
  const mayDeliver = useRef(canSend);
  const notifySent = useRef(onSent);
  useLayoutEffect(() => { notifySent.current = onSent; }, [onSent]);
  useLayoutEffect(() => {
    mayDeliver.current = canSend;
    return () => { mayDeliver.current = false; };
  }, [canSend]);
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
    void window.studio.previewTeamMemberResult(target).then(read => {
      if (!current) return;
      if (read.runId !== runId || read.cardId !== cardId) throw new Error('This member result is unavailable on this device.');
      setPreview(read);
    }).catch((reason: unknown) => { if (current) setPreviewError(problem(reason, 'read')); });
    return () => { current = false; };
  }, [seen, target, runId, cardId, round, reviewAgain]);

  // A board update can arrive even if the upload response was lost. Only reconcile
  // that exact transfer. Neither the saved package nor a new one is sent here.
  const interrupted = step === 'interrupted' || step === 'outdated';
  const checkAt = seen && permitted && interrupted && pending && received && forRun(pending, target) &&
    pending.transferId === received.transferId && pending.runId === received.runId && pending.memberId === received.memberId
    ? received.receivedAt : undefined;
  useEffect(() => {
    if (!pending || !checkAt) { setChecking(false); return; }
    let current = true;
    setChecking(true); setError(undefined);
    void window.studio.checkTeamMemberResultShareReceipt({ ...target, transferId: pending.transferId }).then(receipt => {
      if (!current) return;
      if (!receipt || !confirms(receipt, pending) || receipt.receivedAt !== checkAt) { setError('receipt'); return; }
      rememberSentResult(target.runId, receipt.receivedAt);
      setPending(null); setStep('sent'); notifySent.current?.();
    }).catch((reason: unknown) => {
      if (current) setError(problem(reason, 'receipt'));
    }).finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, [target, pending, checkAt, receiptRound]);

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
  async function deliver(manifest: MemberTransferManifest) {
    // Saving takes time. A change to the card or its permissions can arrive in between.
    if (!mayDeliver.current || !forRun(manifest, target)) { setStep('interrupted'); return; }
    setStep('sending');
    // Asks for a receipt first, so a package that already arrived is not sent again.
    let receipt: MemberTransferReceipt;
    try {
      receipt = await window.studio.sendTeamMemberResultShare({ ...target, transferId: manifest.transferId });
    } catch (reason) {
      if (/changed after packaging/.test(failureText(reason))) setStep('outdated');
      else { setStep('interrupted'); setError(problem(reason, 'receipt')); }
      return;
    }
    if (!receipt || !confirms(receipt, manifest)) { setStep('interrupted'); setError('receipt'); return; }
    rememberSentResult(runId, receipt.receivedAt);
    setPending(null); setStep('sent'); onSent?.();
  }
  const send = (shown: OwnResultDiff) => void act(async () => {
    setStep('saving');
    if (renewing) {
      // Never reuse a pending package for a new handover. The owner may also have
      // received another transfer while the member was reading the comparison.
      const saved = await window.studio.pendingTeamMemberResultShare(target);
      if (saved && !forRun(saved, target)) throw Error();
      if (saved) { setPending(saved); setStep('interrupted'); return; }
      if (!await verifyRenewal?.(missing) || !mayDeliver.current || sentResult(runId) !== missing) {
        setStep('moved'); return;
      }
    }
    const wanted = { ...target, confirmedHeadCommit: shown.headCommit, ...(shown.open && { confirmedOpen: shown.open }) };
    const manifest = await window.studio.prepareTeamMemberResultShare(wanted);
    if (!forRun(manifest, target)) throw Error();
    setPending(manifest);
    // From here on there is a package, so another try has to send this one.
    await deliver(manifest);
  }, 'ready');
  const retry = (manifest: MemberTransferManifest) => void act(() => deliver(manifest), 'interrupted');
  const discard = (manifest: MemberTransferManifest) => void act(async () => {
    if (checking || !forRun(manifest, target)) return;
    await window.studio.cancelTeamMemberResultShare({ ...target, transferId: manifest.transferId });
    setPending(null); setReviewAgain(missing); again();
  }, step);

  if (!seen) return null;
  const message = error ?? previewError;
  const explain = (reason: unknown) => {
    const detail = failureText(reason);
    return knownReason(detail) ? t.message(detail) : t(problems.read);
  };
  const sent = received || (!missing && (sentAt || step === 'sent'));
  const cancel = pending && interrupted && !checking && <button type="button" className="text-button"
    title={t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.')}
    onClick={() => discard(pending)}>{t('Abbrechen')}</button>;
  const nothing = !!diff && !diff.files.length;
  const blockers = preview && !preview.eligibleForContentReview ? preview.blockers : [];
  let text: ReactNode, note: ReactNode, buttons: ReactNode;
  const primary = (label: string, onClick?: () => void) => <button type="button" className="primary-button" disabled={!onClick} onClick={onClick}><Send size={15} aria-hidden />{label}</button>;
  const sendLabel = owner === null ? t('Zum Übernehmen bereitlegen')
    : renewing ? diff?.open ? t('Sichern und erneut an {0} senden', owner) : t('Erneut an {0} senden', owner)
    : correction && diff?.open ? t('Sichern und an {0} senden', owner) : t('An {0} senden', owner);
  if (pending && interrupted && sent && permitted) {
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
  } else if (rights.offline) {
    text = t('Senden geht wieder, sobald der Teamserver erreichbar ist.');
  } else if (!rights.mayShare) {
    text = t('Du darfst hier noch keine Ergebnisse senden.');
    if (owner !== null) note = t('{0} kann es dir unter „Team → Mitglieder“ erlauben.', owner);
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
    note = t('Bitte {0} um die Startfreigabe für eine eigene Arbeitskopie.', owner);
  } else if (step === 'loading') {
    text = message ? null : t('Das Ergebnis wird gelesen …');
  } else if (missing && (!renewing || (step === 'interrupted' && pending))) {
    text = t('Die frühere Sendung ist nicht mehr verfügbar.');
    if (pending) {
      note = t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.');
      buttons = <button type="button" className="primary-button" onClick={() => discard(pending)}>{t('Verwerfen und neu prüfen')}</button>;
    } else if (verifyRenewal) {
      note = t('Die neue Fassung wird separat geprüft.');
      buttons = <button type="button" className="primary-button" onClick={() => { setReviewAgain(missing); again(); }}>{t('Erneut prüfen')}</button>;
    }
  } else if (step === 'outdated' && pending) {
    text = t('Die Dateien haben sich seit dem Sichern geändert.');
    note = t('Verwirf den alten Versand und prüfe die Änderungen erneut. Deine Dateien bleiben erhalten.');
    buttons = <button type="button" className="primary-button" onClick={() => discard(pending)}>{t('Verwerfen und neu prüfen')}</button>;
  } else if (step === 'interrupted' && pending) {
    text = t('Das Senden wurde unterbrochen.');
    note = t('Ein neuer Versuch sendet genau dieses Ergebnis, auch wenn es schon angekommen ist, nur einmal.');
    buttons = <>{primary(t('Nochmal versuchen'), () => retry(pending))}{cancel}</>;
  } else if (step === 'moved') {
    text = t('Seit du das Ergebnis geöffnet hast, hat sich etwas geändert. Sieh es dir noch einmal an.');
    buttons = <button type="button" className="primary-button" onClick={again}>{t('Neu laden')}</button>;
  } else if (nothing) text = t('Dein Agent hat nichts geändert.');
  else if (preview && !preview.eligibleForContentReview) text = t('So lässt sich das Ergebnis noch nicht senden.');
  else if (step === 'ready' && preview && diff) {
    text = owner === null ? t('Passt alles? Dann leg es zum Übernehmen bereit.')
      : correction ? t('Prüfe, welche Dateien du an {0} sendest.', owner) : t('Passt alles? Dann geht das Ergebnis jetzt an {0}.', owner);
    if (preview.open) note = preview.open.more ? t('Mehr als {0} Dateien sind noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length) : t('{0} {0|Datei ist|Dateien sind} noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length);
    buttons = primary(sendLabel, () => send(diff));
  } else text = message || diff === null ? null : t('Das Ergebnis wird gelesen …');

  const folder = step !== 'interrupted' && preview && <button type="button" className="text-button" onClick={() => void window.studio.openTeamMemberWorktree(target)
    .then(path => { if (!path) setError('folder'); }).catch((reason: unknown) => setError(problem(reason, 'folder')))}>{t('Ordner öffnen')}</button>;
  return <section className="card-changes own-result" aria-label={t('Dein Ergebnis')}>
    <div className="adoption-bar" data-step={received && !pending && step !== 'loading' ? 'sent' : step}>
      <p role="status">{text}{note && <small>{note}</small>}</p>
      <span className="adoption-buttons">{folder}{buttons}{!permitted && cancel}</span>
    </div>
    {message && <p className="inline-error" role="alert">{typeof message === 'string' ? t(problems[message]) : t.message(message.known)}</p>}
    {!nothing && blockers.length > 0 && step === 'ready' && <ul className="own-result-blockers">{blockers.map(blocker => <li key={blocker}>{explain(blocker)}</li>)}</ul>}
    {preview && <DiffComparison title={t('Was dein Agent geändert hat')} hint="" source={source} scopes={[]} onShown={setDiff}
      describe={() => ({ summary: '', warning: null, empty: t('Dein Agent hat nichts geändert.') })} explain={explain} />}
  </section>;
}
