import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, GitMerge } from 'lucide-react';
import type { CardResult, MemberResult } from '../../main/team-member-results';
import type { CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
import type { TakenBack } from '../../shared/take-back';
import { CORRECTION_UNKNOWN, validCorrectionAmendment, type TeamCorrection, type TeamResultLook, type TeamResultTarget, type TeamResultTest } from '../../shared/team-result-adoption';
import { reviewBaseMessages } from '../../shared/team-review-base';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { obstacleOf } from '../use-adoption';
import { adoptionText, ownFiles } from './adoption-language';
import { useCheckText } from './check-phrases-language';
import { GitUpload } from './GitUpload';
import { useOwnResultText } from './own-result-language';
import { DiffComparison } from './ReviewDiffPanel';
import { TakeBack } from './TakeBack';
import { TakeBackButton } from './TakeBackButton';
import { useTakeBackText } from './take-back-language';
import { showsCorrection, TeamCorrectionCheckout, useResultFocus } from './TeamCorrectionCheckout';
import { correctionObstacle, reviewOnTeamCopy, useTeamResultText } from './team-result-language';
import { teamPeopleText } from './team-people-language';
import { useReviewWay } from './useReviewWay';
import './adoption-bar.css';
import './team-member-result-preview.css';

type Step = 'loading' | 'open' | 'testing' | 'confirm' | 'adopting' | 'moved' | 'declining' | 'declined' | 'done' | 'taking' | 'out' | 'checking' | 'share' | 'sharing' | 'verify' | 'blocked' | 'failed';
const busySteps: Step[] = ['loading', 'testing', 'adopting', 'declining', 'checking', 'sharing'];
/** A click right after the one before must not answer a question nobody could read yet. */
const READING_TIME = 400;
const NO_FOLDER = /Choose the project folder on this device first/;
const MOVED = /changed since it was shown/;

/** The strip on top of the card for the person who decides. */
export function TeamResultNotice({ name, decision, ownCorrection, outdated, open, onOpen }: {
  /** Who made it, or `null` for an own run. */
  name: string | null; decision: CardResult['decision']; ownCorrection?: boolean; outdated?: boolean; open: boolean; onOpen: () => void;
}) {
  const t = useTeamResultText(), own = useOwnResultText();
  let text: ReactNode;
  if (decision === 'adopted') text = <span className="adoption-done"><Check size={16} aria-hidden />{ownCorrection || name === null ? t('Übernommen') : t('Ergebnis von {0} übernommen', name)}</span>;
  else if (ownCorrection && decision === 'declined') text = t('Änderungen nicht übernommen.');
  else if (ownCorrection) text = outdated ? t('Dein Ergebnis basiert auf einem älteren Teamstand.') : t('Noch nicht freigegeben.');
  else if (decision === 'declined' && name !== null) text = t('Ergebnis von {0} nicht übernommen', name);
  else if (outdated && decision === null) text = open ? t('Abgleich nötig') : t('Ergebnis von {0} auf älterem Stand', name ?? t('Ein Mitglied'));
  // The bar of the open result says the rest.
  else if (open) text = name === null ? own('Dein Agent ist fertig.') : t('{0} ist fertig.', name);
  else text = name === null ? t('Dein Agent ist fertig. Sieh dir das Ergebnis an und übernimm es.') : t('{0} ist fertig. Sieh dir das Ergebnis an und übernimm es.', name);
  return <div className="own-result-notice" role="status"><p>{text}</p>
    {!open && <button type="button" className={decision ? 'text-button' : 'primary-button'} onClick={onOpen}>
      {ownCorrection && !decision && !outdated ? t('Änderungen prüfen und freigeben') :
        decision || name === null || ownCorrection ? own('Ergebnis ansehen') : t('Ergebnis von {0}', name)}</button>}
  </div>;
}

type Props = {
  target: TeamResultTarget;
  /** The owner adopted into the local project folder. */
  localProject?: boolean;
  /** Who made it, or `null` for an own run. */
  name: string | null;
  declined: boolean;
  /** Only the exact, still undecided transfer on a previous team version. */
  outdated?: boolean;
  /** Nothing is fetched before somebody looks. */
  active: boolean; offline: boolean; onDecided?: () => void;
  onTakenBack?: () => void; onOpenCard?: (cardId: string) => void; onOpenTeam?: () => void;
};

/** A pending confirmation can never follow another account or another delivery. */
export function TeamResultAdoption(props: Props) {
  const { workspaceId, projectId, cardId, expectedMemberId, transferId, runId } = props.target;
  const identity = JSON.stringify([workspaceId, projectId, cardId, expectedMemberId, transferId, runId, props.localProject]);
  if (props.outdated && !props.declined) return <OlderResult key={identity} {...props} />;
  return <ResultReview key={identity} {...props} />;
}

/** The files were made for an earlier shared version. Declining is the only decision available here. */
function OlderResult({ target, name, active, offline, onDecided, onOpenTeam }: Props) {
  const t = useTeamResultText(), a = adoptionText(useUiLanguage());
  const [step, setStep] = useState<'open' | 'confirm' | 'declining' | 'declined' | 'failed'>('open');
  const [ready, setReady] = useState(false);
  const [obstacle, setObstacle] = useState<ReturnType<typeof correctionObstacle>>();
  const working = useRef(false), mounted = useRef(false);
  const asking = step === 'confirm', busy = step === 'declining';
  const { bar, requestFocus } = useResultFocus(active && !offline, busy || (asking && !ready));
  const { workspaceId, projectId, cardId, expectedMemberId, transferId } = target;
  const valid = !!name && target.runId === undefined && [workspaceId, projectId, cardId, expectedMemberId, transferId]
    .every(id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id));
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setReady(false);
    if (!asking) return;
    if (!active || offline || !valid) { setStep('open'); return; }
    const timer = window.setTimeout(() => setReady(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [asking, active, offline, valid]);

  async function decline() {
    if (!active || offline || !valid || !transferId || !asking || !ready || working.current) return;
    working.current = true; requestFocus(); setStep('declining');
    try {
      await window.studio.declineTeamResult({ workspaceId, projectId, cardId, expectedMemberId, transferId });
    } catch (reason) {
      if (mounted.current) { setObstacle(correctionObstacle(failureText(reason))); setStep('failed'); }
      return;
    } finally { working.current = false; }
    if (mounted.current) { setStep('declined'); onDecided?.(); }
  }

  if (!active) return null;
  const author = name || t('Ein Mitglied');
  const failed = step === 'failed' || !valid;
  const detail = offline ? t('Öffne das Ergebnis erneut, sobald das Team erreichbar ist.')
    : !valid ? t('Der Teamstand hat sich geändert. Öffne das aktuelle Ergebnis.')
    : failed ? obstacle ? t(obstacle.text) : t('Die Ablehnung ist nicht bestätigt. Öffne das Ergebnis erneut, um die Entscheidung zu prüfen.')
    : asking ? t('Der Teamstand und deine lokalen Dateien bleiben unverändert.')
    : t('Diese Fassung lässt sich hier nicht übernehmen. Klärt im Kartengespräch, wer die Änderungen auf dem aktuellen Teamstand neu einreicht.');
  return <section className="card-changes own-result" aria-label={t('Ergebnis von {0}', author)}>
    <div className="adoption-bar" data-step={step} ref={bar} tabIndex={-1} aria-busy={busy}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <p role={failed ? 'alert' : 'status'}>{step === 'declined' ? t('Ergebnis von {0} nicht übernommen', author)
        : <>{asking ? <strong>{t('Älteres Ergebnis von {0} ablehnen?', author)}</strong>
          : t('Ergebnis von {0} auf älterem Stand', author)}<small>{detail}</small></>}</p>
      {!offline && <span className="adoption-buttons">
        {failed && obstacle?.team && onOpenTeam &&
          <button type="button" className="secondary-button" onClick={onOpenTeam}>{t('Team öffnen')}</button>}
        {!failed && step === 'open' && <button type="button" className="text-button" onClick={event => {
          if (event.detail <= 1) { requestFocus(); setStep('confirm'); }
        }}>{t('Nicht übernehmen')}</button>}
        {!failed && (asking || busy) && <>
          <button type="button" className="secondary-button" disabled={!ready || busy}
            onClick={event => { if (event.detail <= 1) void decline(); }}>{t('Ablehnung bestätigen')}</button>
          <button type="button" className="text-button" disabled={busy}
            onClick={() => { requestFocus(); setStep('open'); }}>{a('cancel')}</button>
        </>}
      </span>}
    </div>
  </section>;
}

function validImpact(impact: TeamCorrection['impact']) {
  return impact === undefined || (!!impact && typeof impact.token === 'string' && /^[a-f0-9]{64}$/.test(impact.token) &&
    Number.isSafeInteger(impact.count) && impact.count > 0 && Array.isArray(impact.titles) &&
    (impact.running === undefined || Number.isSafeInteger(impact.running) && impact.running > 0 && impact.running <= impact.count) &&
    impact.titles.length === Math.min(impact.count, 5) &&
    impact.titles.every(title => typeof title === 'string' && title.trim().length > 0 && title.length <= 120 && !/[\u0000-\u001f\u007f]/.test(title)));
}

type Continuation = NonNullable<TeamCorrection['continuation']>;
type ContinuationChoice = 'continue' | 'replace';

function validContinuation(look: TeamResultLook) {
  const change = look.correction?.continuation;
  // The comparison may display only part of the files checked by the main process.
  return change === undefined || (!!change && validImpact(change) && change.count <= 100_000 &&
    (look.adopted || typeof look.canContinue === 'boolean') && Array.isArray(change.paths) &&
    change.paths.length > 0 && change.paths.length <= 100 && new Set(change.paths).size === change.paths.length &&
    change.paths.every(path => typeof path === 'string' && path.trim().length > 0 && path.length <= 300 &&
      !/[\\:\u0000-\u001f\u007f\ufffd]/.test(path) && !path.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part))));
}

function ContinuationNotice({ change, canContinue, choice, choose, disabled }: {
  change: Continuation; canContinue: boolean; choice?: ContinuationChoice; choose?: (value: ContinuationChoice) => void; disabled: boolean;
}) {
  const t = useTeamResultText(), id = useId();
  const { titles, count, paths } = change;
  const file = (path: string) => <code key={path} dir="ltr">{path}</code>;
  return <div className="team-result-continuation">
    <strong>{t('Frühere Beiträge in denselben Dateien ({0})', count)}</strong>{' '}
    {titles.map((title, index) => <span key={index}>{index !== 0 && ' · '}<bdi>{title}</bdi></span>)}
    {count > titles.length && ' +' + (count - titles.length)}
    {paths.slice(0, 3).map(file)}
    {paths.length > 3 && <details><summary>{t('Weitere Dateien ({0})', paths.length - 3)}</summary>{paths.slice(3).map(file)}</details>}
    <p id={id}>{canContinue ? t('Prüfe, ob die neue Fassung die bisherige Arbeit erhält.')
      : t('Mindestens eine Datei fehlt am bisherigen Ort oder lässt sich nicht prüfen. Diese Fassung zählt für Folgekarten nicht als Nachweis der früheren Beiträge.')}</p>
    {choose && <div role="radiogroup" aria-labelledby={id}
      onClickCapture={event => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } }}>
      {canContinue && <label>
        <input type="radio" name={id} value="continue" checked={choice === 'continue'} disabled={disabled} onChange={() => choose('continue')} />
        <span>{count === 1 ? t.rich('Diese Fassung gilt auch für Folgekarten von „{0}“.', <bdi>{titles[0]}</bdi>)
          : t('Diese Fassung gilt auch für die Folgekarten aller betroffenen Beiträge.')}</span>
      </label>}
      <label>
        <input type="radio" name={id} value="replace" checked={choice === 'replace'} disabled={disabled} onChange={() => choose('replace')} />
        <span><strong>{t('Frühere Fassung ersetzen')}</strong>{' '}{t('Ich plane die Voraussetzungen der Folgekarten unter „Wartet auf“ neu.')}</span>
      </label>
    </div>}
  </div>;
}

function ImpactNotice({ impact }: { impact: NonNullable<TeamCorrection['impact']> }) {
  const t = useTeamResultText();
  return <small data-warning>
    <strong>{impact.running
      ? t('Weitere Arbeiten auf diesem Stand ({0}) · davon noch aktiv ({1})', impact.count, impact.running)
      : t('Weitere Ergebnisse auf diesem Stand ({0})', impact.count)}</strong>{' '}
    {impact.running
      ? t('Laufende Arbeiten und ihre Dateien bleiben auf dem bisherigen Stand. Das Team muss die Änderungen auf den neuen Stand übertragen. Frühere Pakete werden nicht automatisch übernommen.')
      : t('Nach der Freigabe bleiben diese Ergebnisse auf dem bisherigen Stand. Branchloom führt sie nicht automatisch zusammen. Ein neuer Agentenlauf kann nötig sein.')}
    <br />{impact.titles.map((title, index) => {
      const letters = Array.from(title);
      return <span key={index}>{index !== 0 && ' · '}<bdi title={title}>{letters.length > 32 ? letters.slice(0, 31).join('') + '…' : title}</bdi></span>;
    })}{impact.count > impact.titles.length && ' +' + (impact.count - impact.titles.length)}
  </small>;
}

function ResultReview({ target, localProject, name, declined, active, offline, onDecided, onTakenBack, onOpenCard, onOpenTeam }: Props) {
  const t = useTeamResultText(), language = useUiLanguage(), a = adoptionText(language), checks = useCheckText(), b = useTakeBackText();
  const [seen, setSeen] = useState(active);
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<Step>(declined ? 'declined' : 'loading');
  const [look, setLook] = useState<TeamResultLook | null>(null);
  const [test, setTest] = useState<TeamResultTest | null>(null);
  const [error, setError] = useState('');
  /** `undefined` while nobody knows whether everybody starts from the adopted state. */
  const [shared, setShared] = useState<{ done: boolean; commit: string | null }>();
  /** Whether the others can fetch it. `undefined` without a remote behind the folder. */
  const [uploaded, setUploaded] = useState<boolean>();
  const [told, setTold] = useState(true), [column, setColumn] = useState<string>(), [fresh, setFresh] = useState(false);
  /** It is out of the project again, and this is where. */
  const [out, setOut] = useState<TakenBack>(), rest = out ? 'out' : 'done';
  const [answerable, setAnswerable] = useState(false);
  const [selection, setSelection] = useState<ContinuationChoice>();
  const [held, setHeld] = useState<{ decision: ContinuationChoice | undefined }>();
  const inspection = useRef(0);
  const [focusCopy, setFocusCopy] = useState(false);
  const awaiting = useRef<TeamCorrection | null>(null);
  const working = useRef(false), moved = useRef(false), testNext = useRef<{ script: string; from: string | null; head: string } | null>(null);
  const busy = busySteps.includes(step), asking = step === 'confirm' || step === 'share';
  const { bar, requestFocus } = useResultFocus(active && !offline, busy || (asking && !answerable));
  useEffect(() => {
    if (active) setSeen(true);
    if (!active || offline) { testNext.current = null; inspection.current++; }
  }, [active, offline]);
  const scope = { workspaceId: target.workspaceId, projectId: target.projectId, ...(target.expectedMemberId && { expectedMemberId: target.expectedMemberId }) };

  const ownTransfer = name === null && !!target.transferId;
  const source = useMemo(() => ({
    read: async (view: CardDiffView) => {
      try {
        setError('');
        const result = await window.studio.openTeamResult({ ...target, view });
        if (ownTransfer && !result.correction) throw Error(reviewBaseMessages.changed);
        const expected = awaiting.current;
        // A partial warning cannot serve as consent for other people's affected work.
        if (result.correction !== undefined && (!result.correction || !result.token || !validContinuation(result) || !validImpact(result.correction.impact) ||
          (result.correction.amendment !== undefined && !validCorrectionAmendment(result.correction.amendment)) ||
          !showsCorrection(result, result.correction) || typeof result.adopted !== 'boolean')) throw Error(reviewBaseMessages.changed);
        if (expected && (!showsCorrection(result, expected) || typeof result.adopted !== 'boolean'))
          throw Error(reviewBaseMessages.changed);
        return result;
      } catch (reason) { setError(failureText(reason)); throw reason; }
    },
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandTeamResult({ ...target, ...input }),
    pictures: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.picturesOfTeamResult({ ...target, ...input }),
  // Another round is another source, so the comparison reads again as well.
  }), [target, round, ownTransfer]);
  const again = () => { requestFocus(); setStep('loading'); setLook(null); setOut(undefined); setRound(value => value + 1); };
  const reviews = useReviewWay(target.cardId, !!look?.blocker && obstacleOf(look.blocker.reason) === 'review', again);

  function shown(next: TeamResultLook | null) {
    // Another view of the same state does not take back an answer.
    if (next && look && next.adopted === look.adopted && next.token === look.token && next.correction?.impact?.token === look.correction?.impact?.token &&
      (!look.correction || showsCorrection(next, look.correction)) &&
      next.correction?.impact?.running === look.correction?.impact?.running &&
      next.correction?.impact?.count === look.correction?.impact?.count &&
      next.correction?.continuation?.token === look.correction?.continuation?.token && next.canContinue === look.canContinue &&
      next.correction?.amendment?.token === look.correction?.amendment?.token) return setLook(next);
    inspection.current++;
    setHeld(undefined);
    setSelection(undefined);
    setLook(next); setTest(next?.test ?? null);
    const failed = awaiting.current ? 'verify' : 'failed';
    setStep(!next ? failed : next.adopted ? 'done' : moved.current ? 'moved' : 'open');
    if (next && awaiting.current) { setFocusCopy(next.adopted); awaiting.current = null; }
    moved.current = false;
    // It got there another way, for example by hand.
    if (next?.adopted) onDecided?.();
    // Saving a name cannot authorize npm's fallback, an unseen script, or a later revision.
    const choice = testNext.current;
    testNext.current = null;
    if (choice && active && !offline && next?.test && !next.correction && !next.adopted && !next.blocker &&
      next.test.changed === null && next.test.script === choice.script && choice.head === next.head.commit &&
      choice.from === next.from && next.test.state === 'open') void runTest(next);
  }
  const correction = look?.correction;
  const continuation = correction?.continuation;
  const continuationDecision = continuation && typeof look?.canContinue === 'boolean' &&
    (look.canContinue || selection === 'replace') ? selection : undefined;
  useEffect(() => {
    if (correction && step === 'confirm' && (!active || offline)) setStep('open');
  }, [correction, step, active, offline]);
  const sharing = step === 'share' || step === 'sharing', adopted = step === 'done' || step === 'out' || step === 'checking' || sharing;
  useEffect(() => {
    if (!adopted || correction || localProject) return;
    let current = true;
    void window.studio.teamAgentSetup(scope).then(setup => {
      if (current && setup.canManage && setup.localCommit) setShared({ done: setup.commit === setup.localCommit, commit: setup.localCommit });
    }).catch(() => { /* Without an answer nothing is offered. */ });
    return () => { current = false; };
  }, [adopted, target, correction, localProject]);

  /** Whether the server still has a declined result, and for how many days. */
  const [kept, setKept] = useState<Pick<MemberResult, 'removed' | 'missing' | 'daysLeft' | 'correction' | 'decision'> | null>();
  const [refreshKept, setRefreshKept] = useState(0);
  useEffect(() => {
    if (step !== 'declined' || !active) return;
    if (offline) { setKept(null); return; }
    setKept(undefined);
    let current = true;
    void window.studio.teamResults(scope).then(results => {
      if (current) setKept(results.find(({ manifest }) => manifest.transferId === target.transferId) ?? null);
    }).catch(() => { if (current) setKept(null); });
    return () => { current = false; };
  }, [step, active, offline, target, refreshKept]);

  useEffect(() => {
    setAnswerable(false);
    setSelection(step === 'confirm' ? held?.decision : undefined);
    if (step !== 'confirm' && held) setHeld(undefined);
    if (!asking) return;
    const timer = window.setTimeout(() => setAnswerable(true), READING_TIME);
    return () => window.clearTimeout(timer);
  }, [step, held]);

  function verify(expected: TeamCorrection) {
    awaiting.current = expected;
    setStep('verify');
  }

  async function run(next: Step, work: () => Promise<void>) {
    if (working.current || (correction && (!active || offline))) return;
    const before = step, reviewed = inspection.current;
    working.current = true; requestFocus(); setError(''); setStep(next);
    try { await work(); } catch (reason) {
      const text = failureText(reason);
      if (correction && next === 'adopting' && text === CORRECTION_UNKNOWN) return verify(correction);
      // Only a definite refusal before publication preserves this comparison. Each
      // deliberate retry still validates the same token, affected work and rights.
      if (correction && next === 'adopting' && text === reviewBaseMessages.active && reviewed === inspection.current) {
        setAnswerable(false); setHeld({ decision: continuationDecision }); setStep('confirm'); return;
      }
      if (correction && (next === 'adopting' || correctionObstacle(text))) {
        setError(text); setLook(null); setTest(null); setStep('blocked'); return;
      }
      if (MOVED.test(text)) { moved.current = true; again(); } else { setStep(before); setError(text); }
    } finally { working.current = false; }
  }
  const runTest = (shownLook: TeamResultLook) => run('testing', async () => {
    const result = await window.studio.testTeamResult({ ...target, token: shownLook.token });
    setTest(result); setStep(result.state === 'passed' ? 'confirm' : 'open');
  });
  // Without a test, and with one that passed for exactly this state, only the question is left.
  const begin = (shownLook: TeamResultLook) => { if (test && test.state !== 'passed') void runTest(shownLook); else { requestFocus(); setStep('confirm'); } };
  const adopt = (shownLook: TeamResultLook) => run('adopting', async () => {
    const expected = shownLook.correction;
    const done = await window.studio.adoptTeamResult({ ...target, token: shownLook.token, confirm: true,
      ...(expected && { correction: expected }), ...(continuationDecision && { continuationDecision }), ...(!test && { untested: true }) });
    if (expected) {
      if (done?.told !== true || done.commit !== expected.headCommit || done.revision !== expected.expectedRevision + 1)
        return verify(expected);
      setFocusCopy(true);
      window.dispatchEvent(new Event('branchloom:team-base-changed'));
    }
    setTold(done.told); setColumn(done.column); setFresh(true); setStep('done'); onDecided?.();
  });
  const decline = (transferId: string) => run('declining', async () => {
    await window.studio.declineTeamResult({ ...target, transferId, runId: undefined });
    setStep('declined'); onDecided?.();
  });
  const share = (commit: string, sure = false) => run(step === rest ? 'checking' : 'sharing', async () => {
    if (!sure) {
      const now = (await window.studio.teamAgentSetup({ ...scope, upload: true })).uploaded;
      if (!now) {
        setUploaded(now); setStep('share');
        if (step === 'share') setError(t('Branchloom sieht den hochgeladenen Stand noch nicht. Hast du ihn aus diesem Projektordner hochgeladen?'));
        return;
      }
    }
    await window.studio.shareTeamProjectState({ ...scope, commit }); setShared({ done: true, commit }); setStep(rest);
  });
  const choose = () => run('failed', async () => { if (await window.studio.chooseTeamAgentFolder(scope)) again(); });

  if (!seen) return null;
  const obstacle = correctionObstacle(error);
  const failed = step === 'failed' || step === 'verify' || step === 'blocked';
  const blocked = step === 'blocked' || (failed && !!obstacle);
  const branch = look?.branch ?? a('openProject'), noFolder = failed && NO_FOLDER.test(error);
  const otherFolder = error === 'The run belongs to another project folder.';
  const previewOnly = correction && look?.blocker?.reason === reviewOnTeamCopy;
  const unconfirmed = step === 'verify' && !blocked && !noFolder && !otherFolder;
  const main = (label: string, onClick?: () => void, icon?: ReactNode) => <button type="button" className="primary-button"
    disabled={!onClick || busy || (!!correction && (!active || offline)) || (asking && !answerable)}
    onClick={event => { if (event.detail <= 1) onClick?.(); }}>{icon}{label}</button>;
  const other = (label: string, onClick: () => void) => <button type="button" className="text-button" disabled={busy && step !== 'testing'} onClick={onClick}>{label}</button>;
  const merge = <GitMerge size={16} aria-hidden />;
  const files = (paths: string[]) => <div className="adoption-more"><ul>{paths.slice(0, 8).map(path => <li key={path}><code>{path}</code></li>)}{paths.length > 8 && <li>+{paths.length - 8}</li>}</ul></div>;
  const otherTest = (!correction || active && !offline) && <OtherTest reviewFirst={!!correction} onSave={script => void run('loading', async () => {
    testNext.current = active && !offline && look && !correction ? { script, from: look.from, head: look.head.commit } : null;
    try { await window.studio.setTeamResultTestScript({ target, script }); }
    catch (error) { testNext.current = null; throw error; }
    again();
  })} />;
  let text: ReactNode, note: ReactNode, warning: ReactNode, buttons: ReactNode, more: ReactNode, alert = false, wrong = false, refusable = false;

  if (step === 'declined') {
    text = name === null ? target.transferId ? t('Änderungen nicht übernommen.') : a('openProject') : t('Nicht übernommen. {0} sieht das an der Karte.', name);
    if (kept?.removed) note = t.message('The team server no longer has this result.');
    else if (kept === null && !offline) buttons = other(t('Teamstand neu laden'), () => setRefreshKept(value => value + 1));
    else if (!offline && name !== null && !correction && kept?.decision === 'declined' && !kept.missing && !kept.correction) {
      if (kept.daysLeft) note = t('Du kannst es noch {0} übernehmen, dann löscht der Teamserver es.', new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(kept.daysLeft));
      buttons = other(t('Doch übernehmen'), again);
    }
  }
  else if (unconfirmed) {
    text = t('Die Freigabe ist noch nicht bestätigt.');
    note = t('Lade den Teamstand neu, um die Übernahme zu prüfen.');
    buttons = main(t('Teamstand neu laden'), offline ? undefined : again);
  }
  else if (step === 'done' || step === 'out' || step === 'checking') {
    text = out ? /^(?:main|master)$/.test(out.branch) ? b('Nicht mehr im Projekt') : b('Nicht mehr in {0}', out.branch)
      : <span className="adoption-done"><Check size={16} aria-hidden />{a('adopted', branch)}</span>;
    note = [name !== null && (out ? out.told ? t('{0} sieht das jetzt an der Karte.', name) : b('{0} sieht an der Karte weiter „übernommen“. Sag am besten kurz Bescheid.', name)
      : told ? t('{0} sieht das jetzt an der Karte.', name) : t('{0} erfährt es, sobald der Teamserver wieder erreichbar ist.', name)),
      out ? out.column !== undefined && b('Die Karte steht wieder unter „{0}“.', out.column) : column !== undefined && t('Die Karte steht jetzt unter „{0}“.', column),
      shared && (shared.done ? t('Neue Läufe starten jetzt von diesem Stand.') : t('Neue Läufe starten noch vom alten Stand.'))].filter(Boolean).join(' ');
    if (shared?.commit && !shared.done && !offline) {
      const { commit } = shared;
      buttons = main(t('Für alle freigeben'), () => void share(commit));
    }
    buttons = <>{buttons}{out ? other(b('Doch wieder übernehmen'), again) : !offline && step === 'done' && <TakeBackButton onClick={() => { setError(''); setStep('taking'); }} />}</>;
  }
  // A member who cannot find the shared state on the own device cannot start anything from it.
  else if (sharing && shared?.commit) {
    const { commit } = shared;
    const cancel = other(a('cancel'), () => { setError(''); setStep(rest); });
    if (uploaded === undefined) {
      text = <strong>{t('Haben alle im Team diesen Stand schon, zum Beispiel über GitHub?')}</strong>;
      warning = t('Wer ihn nicht im eigenen Ordner hat, kann danach keinen Agenten mehr starten.');
      buttons = <>{main(t('Ja, für alle freigeben'), () => void share(commit, true))}{cancel}</>;
    } else {
      text = <strong>{t('Dieser Stand ist noch nicht hochgeladen.')}</strong>;
      warning = t('Lade ihn zuerst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop. Sonst kann dein Team danach keinen Agenten mehr starten.');
      buttons = <>{main(t('Hochgeladen, jetzt freigeben'), () => void share(commit))}{other(t('Trotzdem freigeben'), () => void share(commit, true))}{cancel}</>;
    }
  } else if (step === 'testing') { text = a('testing', test?.script ?? ''); buttons = other(a('cancel'), () => { if (look) void window.studio.stopTeamResultTest({ token: look.token }); }); }
  else if (step === 'adopting') { text = a('adopting'); buttons = main(a('now'), undefined, merge); }
  else if (step === 'loading' || step === 'declining') text = step === 'loading' ? t('Das Ergebnis wird geholt und geprüft …') : null;
  else if (noFolder) { text = t('Wähle zuerst den Ordner, in dem dein Projekt liegt.'); buttons = main(t('Projektordner wählen'), () => void choose()); }
  else if (!look && onOpenTeam && otherFolder) {
    if (blocked) text = t.message(error);
    buttons = <>{main(t('Team öffnen'), onOpenTeam)}{other(a('again'), again)}</>;
  }
  else if (blocked) {
    alert = true;
    text = obstacle ? t(obstacle.text) : t('Prüfe die Korrektur erneut, bevor du sie freigibst.');
    buttons = obstacle?.team && onOpenTeam
      ? <>{main(t('Team öffnen'), onOpenTeam)}{!offline && other(a('again'), again)}</>
      : main(a('again'), offline ? undefined : again);
  }
  else if (!look) buttons = main(a('again'), again);
  else if (look.conflicts.length) {
    text = /^(?:main|master)$/.test(branch) ? t('Dieses Ergebnis und dein Projekt ändern dieselben Stellen.') : t('Dieses Ergebnis und {0} ändern dieselben Stellen.', branch); alert = refusable = true;
    note = t('Am einfachsten: nicht übernehmen und die Karte vom neuen Stand aus noch einmal laufen lassen.');
    more = files(look.conflicts); buttons = other(a('again'), again);
  } else if (previewOnly) {
    const people = teamPeopleText[language];
    text = t('Dein Ordner hat einen anderen Stand und bleibt unverändert.');
    note = t('Wähle unter „Team → Mitglieder“ erst „{0}“, dann „{1}“. Prüfe die Korrektur in der Kopie erneut.', people.separateCopy, people.useCopy);
    buttons = onOpenTeam ? <>{main(t('Team öffnen'), onOpenTeam)}{other(a('again'), again)}</> : main(a('again'), again);
  } else if (look.blocker) {
    const { reason, files: paths } = look.blocker;
    const own = obstacleOf(reason) === 'target';
    text = own ? a('openProjectFiles') : obstacleOf(reason) === 'commit' ? a('uncommitted') : reviews?.text ?? checks.message(reason); note = own ? a('keepOwn') : reviews?.note;
    alert = refusable = true; more = paths.length > 0 && files(paths); buttons = reviews ? main(reviews.label, reviews.open) : main(a('again'), again);
  } else if (step === 'moved') { text = a('moved'); alert = refusable = true; buttons = main(a('look'), () => begin(look)); }
  else if (step === 'confirm') {
    text = <strong>{correction ? t('Korrektur als Teamstand {0} freigeben?', String(correction.expectedRevision + 1)) : a('confirm', branch)}</strong>;
    warning = !test && t('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
    note = [look.joined && a('joined', branch), test && a('passed', test.script),
      correction ? t('Der bisherige Ordner bleibt unverändert. Jeder wählt die neue Kopie auf dem eigenen Gerät.')
        : look.openFiles && ownFiles(a, !!test)].filter(Boolean).join(' ');
    buttons = <>{main(correction ? t('Für das Team übernehmen') : a('now'),
      continuation && !continuationDecision ? undefined : () => void adopt(look), merge)}{other(a('cancel'), () => { if (continuation) requestFocus(); setStep('open'); })}</>;
    more = look.others && otherTest;
  } else if (test?.state === 'failed') {
    text = a('testFailed'); alert = wrong = refusable = true; note = look.openFiles && a('withoutOwn');
    buttons = main(a('testAgain'), () => void runTest(look));
    more = <>{test.output && <details className="adoption-more" open><summary>{a('output')}</summary><pre>{test.output}</pre></details>}{otherTest}</>;
  } else {
    text = correction ? t('Korrektur für dein Team prüfen') : look.branch ? a('open', look.branch) : a('openProject'); refusable = true;
    if (correction && look.openFiles) note = t('Deine offenen Änderungen bleiben im bisherigen Ordner.');
    if (test) {
      note = name === null ? t('Vorher läuft der Test „npm run {0}“.', test.script) : t('Vorher läuft der Test „npm run {0}“. Er führt Code von {1} auf diesem Gerät aus.', test.script, name);
      if (test.changed !== null) more = <div className="adoption-more"><p>{t('Dieses Ergebnis ändert den Test selbst. Er startet dann:')}</p><pre>{test.changed}</pre></div>;
    }
    const label = test && test.state !== 'passed' ? t('Diese Korrektur testen')
      : name === null && target.transferId ? t('Änderungen prüfen und freigeben') : t('Korrektur prüfen');
    buttons = main(correction ? label : a('adopt'), () => begin(look), merge);
  }
  const { transferId } = target;
  const refuse = refusable && transferId !== undefined && active && !offline && other(t('Nicht übernehmen'), () => void decline(transferId));
  const plain = !!look && (look.adopted || look.conflicts.length > 0);
  const resultLabel = name === null && target.transferId ? t('Eigene Änderungen') : t('Ergebnis von {0}', name ?? '');
  if (step === 'taking') return <section className="card-changes own-result" aria-label={resultLabel}>
    <TakeBack target={target} onOpenCard={onOpenCard} onClose={() => { requestFocus(); setStep('done'); }}
      onDone={done => { requestFocus(); setOut(done); setShared(undefined); setFresh(true); setStep('out'); onTakenBack?.(); }} />
  </section>;
  return <section className="card-changes own-result" aria-label={resultLabel}>
    {correction && step === 'done' ? <TeamCorrectionCheckout target={target} correction={correction} offline={offline} active={active} onOpenTeam={onOpenTeam} focusOnReady={focusCopy} />
    : <div className="adoption-bar" ref={bar} role="group" aria-label={a('area')} tabIndex={-1} data-step={step}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <p role={alert ? 'alert' : 'status'} data-wrong={wrong || undefined}>{text}
        {step === 'confirm' && held && <small data-warning>{t('Ein Agent startet oder der Projektstand wechselt gerade. Warte kurz und bestätige dann erneut.')}</small>}
        {warning && <small data-warning>{warning}</small>}{note && <small>{note}</small>}
        {correction?.amendment && (step === 'open' || step === 'confirm' || step === 'moved') && <small data-warning>
          <strong>{t('Nach dem Agentenlauf geändert')}</strong>{' '}
          {t('Dateiliste seit Laufende · {0} hinzugefügt, {1} weggelassen. Prüfe den Vergleich vor der Freigabe.',
            String(correction.amendment.added), String(correction.amendment.removed))}</small>}
        {correction?.impact && (step === 'open' || step === 'confirm' || step === 'moved') && <ImpactNotice impact={correction.impact} />}</p>
      {continuation && typeof look?.canContinue === 'boolean' && (step === 'open' || step === 'confirm' || step === 'moved') &&
        <ContinuationNotice key={continuation.token} change={continuation} canContinue={look.canContinue} choice={continuationDecision}
          choose={step === 'confirm' ? setSelection : undefined} disabled={!answerable || !active || offline} />}
      {(buttons || refuse) && <span className="adoption-buttons">{buttons}{refuse}</span>}
    </div>}
    {error && !noFolder && !blocked && !unconfirmed && <p className="inline-error" role="alert">{t.message(error)}</p>}
    {more}
    {adopted && !correction && target.expectedMemberId && <GitUpload fresh={fresh}
      scope={localProject ? { projectId: target.projectId }
        : { workspaceId: target.workspaceId, projectId: target.projectId, memberId: target.expectedMemberId }}
      onUploaded={() => { if (step === 'share' && uploaded === false) { setError(''); setStep(rest); } }} />}
    {step !== 'declined' && step !== 'verify' && !blocked && !out && !noFolder && <DiffComparison
      title={previewOnly ? t('Korrektur auf Teamstand {0}', String(correction.expectedRevision))
        : plain && name !== null ? t('Was {0} geändert hat', name) : t('Das ändert sich in deinem Projekt')} hint="" source={source} scopes={[]} onShown={shown}
      describe={() => ({ summary: '', warning: null, empty: t('Das Ergebnis ändert nichts an deinem Projekt.') })} explain={() => ''} />}
  </section>;
}

function OtherTest({ onSave, reviewFirst }: { reviewFirst: boolean; onSave: (script: string) => void }) {
  const t = useTeamResultText(), a = adoptionText(useUiLanguage()), [name, setName] = useState('');
  return <details className="adoption-more"><summary>{t('Anderen Test nehmen')}</summary>
    <form className="adoption-script" onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
      <label><code>npm run</code><input value={name} maxLength={64} placeholder="test" aria-label={t('Welches Skript aus der package.json soll laufen?')} onChange={event => setName(event.target.value)} /></label>
      <button type="submit" className="primary-button" disabled={!name.trim()}>{reviewFirst ? t('Test auswählen') : a('saveAndTest')}</button>
    </form></details>;
}
