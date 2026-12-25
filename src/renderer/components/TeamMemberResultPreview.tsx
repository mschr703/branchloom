import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Send } from 'lucide-react';
import type { OwnResultDiff } from '../../main/own-result-diff';
import type { TeamMemberResultPreview as Preview } from '../../main/team-member-result-preview';
import type { CardResult } from '../../main/team-member-results';
import type { MemberTransferManifest } from '../../main/team-member-transfer-store';
import type { CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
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
type Step = 'loading' | 'ready' | 'sending' | 'interrupted' | 'moved' | 'sent';

/** What stands between a result and its owner, apart from the result itself. */
export interface HandoverRights {
  /** Name of the owner, or `null` when the member of the run owns the team. */
  owner: string | null;
  mayShare: boolean;
  /** The cloud cannot hand results over yet. */
  noPickup: boolean;
  offline: boolean;
}

/** What the team server knows about a result that arrived there. */
type Received = Pick<CardResult, 'decision'>;
/** Where a sent result is now. */
function SentLine({ owner, received }: { owner: string | null; received?: Received }) {
  const t = useOwnResultText(), r = useTeamResultText(), decision = received?.decision;
  if (decision === 'declined') return r('{0} hat dein Ergebnis nicht übernommen.', owner ?? t('Owner'));
  return <span className="adoption-done"><Check size={16} aria-hidden />{owner === null ? t('Liegt zum Übernehmen bereit') : decision === 'adopted' ? r('{0} hat dein Ergebnis übernommen.', owner) : t('Ergebnis an {0} gesendet', owner)}</span>;
}

/** The one line on top of the card that says what comes next after an own run. */
export function OwnResultNotice({ runId, rights, received, open, onOpen }: { runId: string; rights: HandoverRights; received?: Received; open: boolean; onOpen: () => void }) {
  const t = useOwnResultText(), { owner } = rights;
  const sent = received || sentResult(runId), sendable = owner !== null && rights.mayShare && !rights.noPickup;
  // The bar of the open result says the rest.
  if (open) return <div className="own-result-notice" role="status"><p>{t('Dein Agent ist fertig.')}</p></div>;
  return <div className="own-result-notice" role="status">
    <p>{sent ? <SentLine owner={owner} received={received} />
      : sendable ? t('Dein Agent ist fertig. Sieh dir das Ergebnis an und schick es an {0}.', owner) : t('Dein Agent ist fertig. Sieh dir an, was er geändert hat.')}</p>
    <button type="button" className={sent ? 'text-button' : 'primary-button'} onClick={onOpen}>{t('Ergebnis ansehen')}</button>
  </div>;
}

/** An own run on this device: what it changed, and the one click that sends exactly this to the owner. */
export function TeamMemberResultPreview({ workspaceId, projectId, cardId, runId, rights, received, active, onSent }: {
  workspaceId: string; projectId: string; cardId: string; runId: string; rights: HandoverRights; received?: Received;
  /** Nothing is read before somebody looks. */
  active: boolean; onSent?: () => void;
}) {
  const t = useOwnResultText(), r = useTeamResultText(), { owner } = rights;
  const target = useMemo(() => ({ workspaceId, projectId, cardId, runId }), [workspaceId, projectId, cardId, runId]);
  const [seen, setSeen] = useState(active);
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<Step>(sentResult(runId) ? 'sent' : 'loading');
  const [preview, setPreview] = useState<Read | null>(null);
  /** `undefined` while it is read, `null` once it could not be read. */
  const [diff, setDiff] = useState<OwnResultDiff | null>();
  const [pending, setPending] = useState<MemberTransferManifest | null>(null);
  const [error, setError] = useState('');
  const working = useRef(false);
  useEffect(() => { if (active) setSeen(true); }, [active]);

  useEffect(() => {
    if (!seen) return;
    let current = true;
    void Promise.all([window.studio.previewTeamMemberResult(target), window.studio.pendingTeamMemberResultShare(target)]).then(([read, saved]) => {
      if (!current) return;
      if (read.runId !== runId || read.cardId !== cardId) throw new Error('This member result is unavailable on this device.');
      setPreview(read); setPending(saved); setError('');
      setStep(sentResult(runId) ? 'sent' : saved ? 'interrupted' : 'ready');
    }).catch((reason: unknown) => { if (current) setError(failureText(reason)); });
    return () => { current = false; };
  }, [seen, target, runId, cardId, round]);

  const source = useMemo(() => ({
    read: (view: CardDiffView) => window.studio.previewOwnResultDiff({ ...target, view }),
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandOwnResultDiff({ ...target, ...input }),
  // Another round is another source, so the comparison reads again as well.
  }), [target, round]);
  const again = () => { setStep('loading'); setError(''); setPreview(null); setDiff(undefined); setRound(value => value + 1); };

  async function act(work: () => Promise<void>, otherwise: Step) {
    if (working.current) return;
    working.current = true; setError('');
    try { await work(); } catch (reason) {
      const text = failureText(reason);
      if (/changed after inspection/.test(text)) setStep('moved');
      else { setStep(otherwise); setError(text); }
    } finally { working.current = false; }
  }
  async function deliver(manifest: MemberTransferManifest) {
    // Asks for a receipt first, so a package that already arrived is not sent again.
    const receipt = await window.studio.sendTeamMemberResultShare({ ...target, transferId: manifest.transferId });
    rememberSentResult(runId, receipt.receivedAt);
    setPending(null); setStep('sent'); onSent?.();
  }
  const send = (shown: OwnResultDiff) => { setStep('sending'); void act(async () => {
    const wanted = { ...target, confirmedHeadCommit: shown.headCommit, ...(shown.open && { confirmedOpen: shown.open }) };
    const manifest = await window.studio.prepareTeamMemberResultShare(wanted);
    setPending(manifest);
    // From here on there is a package, so another try has to send this one.
    await deliver(manifest).catch((reason: unknown) => { setStep('interrupted'); setError(failureText(reason)); });
  }, 'ready'); };
  const retry = (manifest: MemberTransferManifest) => { setStep('sending'); void act(() => deliver(manifest), 'interrupted'); };
  const discard = (manifest: MemberTransferManifest) => void act(async () => {
    await window.studio.cancelTeamMemberResultShare({ ...target, transferId: manifest.transferId });
    setPending(null); again();
  }, 'interrupted');

  if (!seen) return null;
  const nothing = !!diff && !diff.files.length;
  const blockers = preview && !preview.eligibleForContentReview ? preview.blockers : [];
  let text: ReactNode, note: ReactNode, buttons: ReactNode;
  const primary = (label: string, onClick?: () => void) => <button type="button" className="primary-button" disabled={!onClick} onClick={onClick}><Send size={15} aria-hidden />{label}</button>;
  const sendLabel = owner === null ? t('Zum Übernehmen bereitlegen') : t('An {0} senden', owner);
  if (received || step === 'sent') {
    text = <SentLine owner={owner} received={received} />;
    note = owner === null ? t('Du findest es im Team unter „Entscheidungen“.') : received?.decision === 'adopted' ? null
      : received?.decision === 'declined' ? r('Frag im Gespräch der Karte nach oder lass die Karte noch einmal laufen.') : t('{0} kann es jetzt ansehen und übernehmen.', owner);
  } else if (rights.noPickup) {
    text = t('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.');
    note = t('Das kommt mit dem nächsten Update des Teamservers. Dein Ergebnis bleibt auf diesem Gerät.');
  } else if (step === 'sending') {
    text = t('Ergebnis wird gesendet …'); buttons = primary(sendLabel);
  } else if (rights.offline) {
    text = t('Senden geht wieder, sobald der Teamserver erreichbar ist.');
  } else if (!rights.mayShare) {
    text = t('Du darfst hier noch keine Ergebnisse senden.');
    if (owner !== null) note = t('{0} kann es dir unter „Team → Mitglieder“ erlauben.', owner);
  } else if (step === 'interrupted' && pending) {
    text = t('Das Senden wurde unterbrochen.');
    note = t('Ein neuer Versuch sendet genau dieses Ergebnis, auch wenn es schon angekommen ist, nur einmal.');
    buttons = <>{primary(t('Nochmal versuchen'), () => retry(pending))}<button type="button" className="text-button" onClick={() => discard(pending)}>{t('Abbrechen')}</button></>;
  } else if (step === 'moved') {
    text = t('Seit du das Ergebnis geöffnet hast, hat sich etwas geändert. Sieh es dir noch einmal an.');
    buttons = <button type="button" className="primary-button" onClick={again}>{t('Neu laden')}</button>;
  } else if (nothing) text = t('Dein Agent hat nichts geändert.');
  else if (blockers.length) text = t('So lässt sich das Ergebnis noch nicht senden.');
  else if (preview && diff) {
    text = owner === null ? t('Passt alles? Dann leg es zum Übernehmen bereit.') : t('Passt alles? Dann geht das Ergebnis jetzt an {0}.', owner);
    if (preview.open) note = preview.open.more ? t('Mehr als {0} Dateien sind noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length) : t('{0} {0|Datei ist|Dateien sind} noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.', preview.open.paths.length);
    buttons = primary(sendLabel, () => send(diff));
  } else text = error || diff === null ? null : t('Das Ergebnis wird gelesen …');

  const folder = step !== 'interrupted' && preview && <button type="button" className="text-button" onClick={() => void window.studio.openTeamMemberWorktree(target)
    .then(path => { if (!path) throw new Error('The member run worktree is unavailable on this device.'); }).catch((reason: unknown) => setError(failureText(reason)))}>{t('Ordner öffnen')}</button>;
  return <section className="card-changes own-result" aria-label={t('Dein Ergebnis')}>
    <div className="adoption-bar" data-step={received ? 'sent' : step}>
      <p role="status">{text}{note && <small>{note}</small>}</p>
      <span className="adoption-buttons">{folder}{buttons}</span>
    </div>
    {error && <p className="inline-error" role="alert">{t.message(error)}</p>}
    {!nothing && blockers.length > 0 && step === 'ready' && <ul className="own-result-blockers">{blockers.map(blocker => <li key={blocker}>{t.message(blocker)}</li>)}</ul>}
    {preview && <DiffComparison title={t('Was dein Agent geändert hat')} hint="" source={source} scopes={[]} onShown={setDiff}
      describe={() => ({ summary: '', warning: null, empty: t('Dein Agent hat nichts geändert.') })} explain={reason => t.message(reason)} />}
  </section>;
}
