import { useUiLanguage } from '../ui-language';
import { teamPeopleText } from './team-people-language';
import { correctionObstacle, useTeamResultText } from './team-result-language';
import { repositoryText } from './repository-language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { teamGitVersionMissing, type TeamAgentScope, type TeamAgentSetup } from '../../shared/team-agent-setup';
import { isTeamOutage } from '../../shared/team-outage';
import { reviewBaseMessage } from '../review-base-message';
import { failureText, isUnanswered } from '../failure-text';
import { validBaseCommit } from '../../shared/team-card-base';
import { teamTerminalMessages } from '../../shared/team-terminal';
import { reviewBaseMessages, type ReviewBaseLocal } from '../../shared/team-review-base';
import { phraseBook, shownFailure } from '../phrase-book';
import { jointMessages } from './joint-message-language';
import { ChangelogRevision } from './ChangelogInspector';
import { copyOffer, recoveryTarget, TeamCorrectionRecovery } from './TeamCorrectionRecovery';
import { TeamCopyRecipients } from './TeamCopyRecipients';
import { useTeamCopyText } from './team-copy-language';
import { GitUploadSwitch, TeamStateSwitch } from './GitUpload';
import './team-agent-setup.css';

const setupMessages = phraseBook({}, jointMessages);
const updateRequired = 'Bitte den Teamserver aktualisieren.';
function messageOf(reason: unknown, t = teamPeopleText.de) {
  const message = (reason instanceof Error ? reason.message : String(reason))
    .replace(/^Error invoking remote method '[^']+': Error: /u, '');
  if (message === updateRequired) return t.update;
  return isTeamOutage(message) ? t.offline : message;
}

type Checkout = TeamAgentSetup | { kind: 'legacy'; checkoutPath: string | null };
type Step = 'overview' | 'change' | 'empty' | 'commit' | 'local';

function sameCorrectionChoice(before: TeamAgentSetup, after: Checkout) {
  if (after.kind !== 'commit' || !after.corrected || after.repositoryName || after.repositoryRequired) return false;
  const source = before.incomingCorrection ?? before.correctionSource;
  const next = after.incomingCorrection ?? after.correctionSource;
  return after.commit === before.commit && after.revision === before.revision && after.canManage === before.canManage &&
    after.checkoutPath === before.checkoutPath && after.localCommit === before.localCommit &&
    after.packetTarget === before.packetTarget && after.follow?.packetTarget === before.follow?.packetTarget &&
    after.ready === before.ready && after.correctionReady === before.correctionReady &&
    before.incomingCorrection?.grantId === after.incomingCorrection?.grantId &&
    source?.transferId === next?.transferId && source?.baseCommit === next?.baseCommit &&
    source?.cardId === next?.cardId && source?.runId === next?.runId;
}
interface Props extends TeamAgentScope {
  memberId?: string;
  owner?: boolean;
  compact?: boolean;
  disabled?: boolean;
  onCheckoutChange?: (path: string | null) => void;
  onOpenTeam?: () => void;
  onGrantsAvailable?: (available: boolean) => void;
}

async function readSetup(scope: TeamAgentScope, compact: boolean): Promise<Checkout> {
  if (window.studio.teamAgentSetup) {
    try { return await window.studio.teamAgentSetup(scope); }
    catch (reason) {
      // Older coordinators can still run against a host checkout. Never downgrade on access or network errors.
      if (messageOf(reason) !== updateRequired) throw reason;
    }
  }
  if (!compact || !window.studio.teamMemberCheckout) throw new Error(updateRequired);
  return { kind: 'legacy', checkoutPath: await window.studio.teamMemberCheckout(scope) };
}

function folderName(path: string) {
  return <strong title={path}>{path.split(/[\\/]/).at(-1) || path}</strong>;
}

function checkoutStatus(setup: Checkout, manage: boolean, step: Step, compact: boolean, t: typeof teamPeopleText.de,
  alternate?: ReviewBaseLocal['expectedCheckout']) {
  if (step === 'local' && setup.kind === 'commit') return <>
    {alternate && <>{t.localFolder} {folderName(alternate.path)} · <code title={alternate.head}>{alternate.head.slice(0, 12)}</code><br /></>}
    {t.continueOn}{' '}{alternate && setup.corrected && setup.ready && <>{t.recoveryVersion} {setup.revision} · </>}
    <code title={setup.commit ?? undefined}>{setup.commit?.slice(0, 12)}</code> {t.continueQuestion}
    {' '}{alternate ? t.separateHint : t.checkoutHint}
  </>;
  if (manage && step === 'empty') return t.emptyHint;
  if (manage && step === 'commit' && setup.kind !== 'legacy') {
    return <>{setup.checkoutPath && folderName(setup.checkoutPath)} · <code>{setup.localCommit}</code><br />
      {setup.uploaded === false ? t.notUploaded : t.hashOnly}</>;
  }
  if (setup.kind === 'unset') return manage ? t.chooseBase
    : setup.canManage ? t.setBase
    : t.askOwner;
  if (setup.kind === 'legacy') return setup.checkoutPath ? <>{t.localFolder} {folderName(setup.checkoutPath)}</>
    : t.chooseCopy;
  // First what to do, then the version it is about.
  const version = compact && setup.commit && <small className="team-agent-version">{setup.repositoryName || t.version}{' '}
    <code title={setup.commit}>{setup.commit.slice(0, 10)}</code></small>;
  if (setup.kind === 'commit' && setup.corrected && !setup.repositoryName) {
    if (alternate && setup.ready) {
      // The team version is available to runs, but this folder still displays its own files.
      const [before, after] = t.correctionForRuns.replace('{revision}', String(setup.revision))
        .replace('{action}', t.separateCopy).split('{folder}');
      return <>{before}<bdi>{folderName(alternate.path)}</bdi>{after}{version}</>;
    }
    if (alternate) return <>{t.correctionAvailable}{version}</>;
    if (!setup.ready) {
      if (setup.canFetch && setup.checkoutPath && setup.localCommit && !setup.correctionReady) return <>{t.newState}{version}</>;
      const help = !setup.canManage ? t.correctionMember
        : setup.checkoutPath && setup.localCommit ? t.correctionOwner : t.correctionFolder;
      return <>{help}{version}</>;
    }
  }
  if (setup.ready && setup.checkoutPath) {
    if (setup.kind === 'empty') return <span title={setup.checkoutPath}>{t.ready}</span>;
    return <>{t.readyIn} {folderName(setup.checkoutPath)}{version}{alternate && <> {t.distinctHead}</>}</>;
  }
  if (setup.kind === 'empty') return t.needCopy;
  if ((setup.kind === 'commit' || (setup.kind === 'host' && setup.canFetch)) &&
      setup.checkoutPath && setup.localCommit && setup.localCommit !== setup.commit)
    return <>{setup.canFetch ? t.newState : t.pending}{version}</>;
  return <>{setup.checkoutPath ? t.wrongFolder : t.chooseRoot}{version}</>;
}

/** Only a local stop is available without a fresh answer from the team. */
export function StopTeamStateFollow({ workspaceId, projectId, expectedMemberId }: Required<TeamAgentScope>) {
  if (!workspaceId || !projectId || !expectedMemberId || typeof window === 'undefined' ||
      typeof window.studio?.canStopTeamStateFollow !== 'function' || typeof window.studio.stopTeamStateFollow !== 'function') return null;
  return <LocalStop key={JSON.stringify([workspaceId, projectId, expectedMemberId])}
    workspaceId={workspaceId} projectId={projectId} expectedMemberId={expectedMemberId} />;
}

function LocalStop(scope: Required<TeamAgentScope>) {
  const copy = useTeamCopyText();
  const [status, setStatus] = useState<'hidden' | 'idle' | 'saving' | 'stopped' | 'failed'>('hidden');
  const sent = useRef(false);
  const { workspaceId, projectId, expectedMemberId } = scope;

  useEffect(() => {
    let current = true;
    void window.studio.canStopTeamStateFollow({ workspaceId, projectId, expectedMemberId }).then(enabled => {
      if (current && enabled === true) setStatus('idle');
    }, () => { /* Without a confirmed local choice there is nothing to offer. */ });
    return () => { current = false; };
  }, [workspaceId, projectId, expectedMemberId]);

  if (status === 'hidden') return null;

  async function stop() {
    if (sent.current) return;
    sent.current = true;
    setStatus('saving');
    try {
      await window.studio.stopTeamStateFollow(scope);
      setStatus('stopped');
    } catch {
      sent.current = false;
      setStatus('failed');
    }
  }

  return <div className="team-agent-summary">
    {status === 'stopped' ? <p role="status">{copy('Der automatische Abruf für Git und Team-Pakete ist für dieses Projekt auf diesem Gerät ausgeschaltet.')}</p> : <>
      <p>{copy('Nur für dieses Projekt auf diesem Gerät. Bereits geladene Dateien bleiben erhalten.')}</p>
      <div className="team-agent-options">
        <button type="button" className="secondary-button" disabled={status === 'saving'}
          onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}
          onClick={event => { if (event.detail <= 1) void stop(); }}>
          {copy('Automatischen Abruf für Git und Team-Pakete ausschalten')}
        </button>
      </div>
      {status === 'failed' && <p className="inline-error" role="alert">{copy('Das Ausschalten konnte nicht bestätigt werden. Versuche es noch einmal.')}</p>}
    </>}
  </div>;
}

export function TeamAgentSetupPanel(props: Props) {
  // A pending folder choice or confirmation belongs to exactly one project.
  return <ProjectSetup key={`${props.workspaceId}:${props.projectId}:${props.memberId ?? ''}`} {...props} />;
}

function ProjectSetup({ workspaceId, projectId, memberId, compact = false, owner, disabled, onCheckoutChange, onOpenTeam, onGrantsAvailable }: Props) {
  const scope = { workspaceId, projectId };
  const localScope = memberId ? { ...scope, expectedMemberId: memberId } : scope;
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const repository = repositoryText(language);
  const copy = useTeamCopyText();
  const [setup, setSetup] = useState<Checkout | null>(null);
  const [step, setStep] = useState<Step>('overview');
  const [canSwitch, setCanSwitch] = useState(false);
  const switching = useRef(false);
  const ownChange = useRef<Event | null>(null);
  const checkoutSelection = useRef(0);
  const focusCopy = useRef(false);
  const confirmCopy = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  // The last reading got no answer. That settles itself once the team server is there again.
  const [unread, setUnread] = useState(false);
  const canGrant = Boolean(owner && !compact && setup && setup.kind !== 'legacy');
  const required = setup && setup.kind !== 'legacy' && setup.repositoryRequired;
  const connected = setup && setup.kind !== 'legacy' && setup.repositoryName;
  const manage = Boolean(!required && !connected && canGrant && setup && setup.kind !== 'legacy' && setup.kind !== 'host' && setup.canManage);
  const path = setup && (setup.kind === 'legacy' || (setup.ready && setup.kind !== 'unset')) ? setup.checkoutPath : null;
  const locked = Boolean(disabled || busy);
  // A run can already use the team's commit even while a different one is open in this folder.
  const gitFetch = setup && setup.kind !== 'legacy' && setup.canFetch && (!setup.corrected ||
    (setup.kind === 'commit' && !setup.ready && !setup.correctionReady && !setup.choiceId && !connected && !required &&
      !!memberId && !!setup.checkoutPath && validBaseCommit(setup.localCommit) && validBaseCommit(setup.commit)));
  const alternate = setup?.kind === 'commit' && (setup.ready || (setup.corrected && setup.canManage && setup.correctionReady))
    && !gitFetch && !connected && !required
    && memberId && typeof window.studio.useLocalReviewBase === 'function' && setup.checkoutPath
    && Number.isSafeInteger(setup.revision) && setup.revision > 0 && validBaseCommit(setup.commit)
    && validBaseCommit(setup.localCommit) && setup.commit !== setup.localCommit
    ? { path: setup.checkoutPath, head: setup.localCommit } : undefined;
  const choosingCopy = step === 'local' && !!alternate;
  const correctionChoice = step === 'local' && setup?.kind === 'commit' && setup.corrected ? setup : null;
  const [rechecking, setRechecking] = useState(false);
  const [staleChoice, setStaleChoice] = useState(false);
  const [missingBase, setMissingBase] = useState<TeamAgentSetup>();
  const [gitBehind, setGitBehind] = useState<TeamAgentSetup>();
  const openSource = useRef<HTMLButtonElement>(null);
  const readingChoice = useRef(false);
  const issue = correctionObstacle(error), resultText = useTeamResultText();
  useEffect(() => {
    if (disabled && !busy && correctionChoice) { focusCopy.current = false; setStep('overview'); }
  }, [disabled, busy, correctionChoice]);

  useEffect(() => {
    setCanSwitch(false);
    if (!choosingCopy || locked) return;
    const timer = window.setTimeout(() => setCanSwitch(true), 400);
    return () => window.clearTimeout(timer);
  }, [choosingCopy, locked, setup]);

  useLayoutEffect(() => {
    if (!choosingCopy || locked || rechecking || !canSwitch || !focusCopy.current) return;
    focusCopy.current = false;
    if (document.activeElement === document.body) confirmCopy.current?.focus({ preventScroll: true });
  }, [choosingCopy, locked, rechecking, canSwitch]);

  useLayoutEffect(() => {
    onCheckoutChange?.(busy || error ? null : path);
    return () => onCheckoutChange?.(null);
  }, [path, busy, error, onCheckoutChange]);
  useLayoutEffect(() => {
    onGrantsAvailable?.(canGrant);
    return () => onGrantsAvailable?.(false);
  }, [canGrant, onGrantsAvailable]);

  function readFailed(reason: unknown, retry = true) {
    const offline = isUnanswered(failureText(reason));
    setSetup(null); setStep('overview'); setMissingBase(undefined); setGitBehind(undefined);
    setError(offline ? t.offline : messageOf(reason, t)); setUnread(retry && offline);
  }
  useEffect(() => {
    let active = true;
    setSetup(null); setStep('overview'); setError(''); setUnread(false); setStaleChoice(false); setMissingBase(undefined); setGitBehind(undefined);
    void readSetup({ workspaceId, projectId, expectedMemberId: memberId }, compact).then((value) => {
      if (active) setSetup(value);
    }).catch((reason) => { if (active) readFailed(reason); });
    return () => { active = false; };
  }, [workspaceId, projectId, compact, refresh]);

  useEffect(() => {
    const changed = (event: Event) => {
      if (event !== ownChange.current && !locked && step === 'overview') setRefresh(value => value + 1);
    };
    window.addEventListener('branchloom:team-base-changed', changed);
    return () => window.removeEventListener('branchloom:team-base-changed', changed);
  }, [locked, step]);

  // A corrected copy can change in another window or on another device. Recheck
  // an open choice in place, but never silently substitute a new confirmation.
  useEffect(() => {
    if ((step !== 'overview' && !correctionChoice) || locked || !unread && (!setup || setup.kind === 'legacy' || error)) return;
    let active = true, reading = false, again = false;
    const selection = checkoutSelection.current;
    const current = () => active && checkoutSelection.current === selection;
    const check = () => {
      if (!current() || document.hidden || switching.current) return;
      if (reading) { again = true; return; }
      reading = true;
      if (correctionChoice) {
        readingChoice.current = true;
        if (document.activeElement === confirmCopy.current) focusCopy.current = true;
        setRechecking(true);
      }
      void readSetup({ workspaceId, projectId, expectedMemberId: memberId }, compact).then((next) => {
        if (!current() || switching.current) return;
        if (correctionChoice) {
          if (sameCorrectionChoice(correctionChoice, next)) return;
          focusCopy.current = false; setCanSwitch(false); setStaleChoice(true); setStep('overview');
        }
        setSetup(next);
        if (unread) { setUnread(false); setError(''); }
      }).catch((reason) => {
        if (!current() || switching.current) return;
        if (correctionChoice) { focusCopy.current = false; setCanSwitch(false); setStep('overview'); }
        readFailed(reason);
      }).finally(() => {
        reading = false;
        if (!current()) return;
        if (correctionChoice) { readingChoice.current = false; setRechecking(false); }
        if (again) { again = false; check(); }
      });
    };
    if (unread) check();
    const timer = setInterval(check, unread ? 5_000 : 15_000);
    document.addEventListener('visibilitychange', check);
    if (correctionChoice) window.addEventListener('branchloom:team-base-changed', check);
    return () => {
      active = false; clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      if (correctionChoice) {
        window.removeEventListener('branchloom:team-base-changed', check);
        readingChoice.current = false; setRechecking(false);
      }
    };
  }, [workspaceId, projectId, memberId, compact, step, locked, setup, error, unread, correctionChoice]);

  async function run(label: string, operation: () => Promise<Checkout | null>, share = false) {
    if (locked || !setup) return;
    setMissingBase(undefined); setGitBehind(undefined); setStaleChoice(false); setBusy(label);
    try {
      const next = await operation();
      if (!next) return;
      setSetup(next);
      // A newer base discovered during folder selection needs its own explicit change action.
      const confirm = share && next.kind !== 'legacy' && setup.kind !== 'legacy' &&
        next.revision === setup.revision && next.localCommit && next.localCommit !== next.commit;
      setStep(confirm ? 'commit' : 'overview');
    } catch (reason) {
      readFailed(reason, false);
    } finally { setBusy(''); }
  }

  function chooseLocal() {
    void run(t.checkingFolder, async () => {
      if (setup?.kind !== 'legacy') return window.studio.chooseTeamAgentFolder(localScope);
      const checkoutPath = await window.studio.chooseTeamMemberCheckout(localScope);
      return checkoutPath ? { kind: 'legacy', checkoutPath } : null;
    });
  }

  function publish() {
    if (!manage || !setup || setup.kind === 'legacy' || (step !== 'empty' && step !== 'commit')) return;
    const commit = step === 'commit' ? setup.localCommit : null;
    if (step === 'commit' && !commit) return;
    void run(t.savingVersion, () => window.studio.publishTeamAgentBase({
      ...localScope, kind: step, commit, expectedRevision: setup.revision,
      ...step === 'commit' && setup.choiceId && { choiceId: setup.choiceId },
    }));
  }


  const confirming = manage && (step === 'empty' || step === 'commit');
  const current = step === 'overview' && !locked && !error && setup?.kind === 'commit' ? setup : null;
  const follow = step === 'overview' && !error && !required && !connected && setup?.kind === 'commit' && !setup.choiceId
    ? setup.follow : undefined;
  // A failed automatic pickup can return the offer seen before the final access check.
  const packetProblem = follow?.packets && !owner && current?.incomingCorrection && !current.canManage
    ? follow.problem : undefined;
  const stalePacket = packetProblem === reviewBaseMessages.denied || packetProblem === reviewBaseMessages.changed ||
    packetProblem === reviewBaseMessages.unconfirmed;
  const recovery = !stalePacket && current && (manage || (!owner && current.canManage === false)) ? recoveryTarget(current) : undefined;
  const packetTarget = !owner && memberId && current && !current.canManage && current.checkoutPath && current.localCommit &&
    typeof follow?.packets === 'boolean' ? follow.packetTarget : undefined;
  const packet = packetTarget && recovery?.grantId ? { packetTarget, grantId: recovery.grantId } : undefined;
  const fetchable = !stalePacket && (gitFetch || !!packet);
  const showGit = !!follow && !!(gitFetch || !compact && (follow.on || setup?.kind === 'commit' && !setup.canManage && !setup.corrected));
  const showPackets = !!memberId && (follow?.packets === true || !!packet);
  const openIncoming = compact && memberId && recovery?.grantId && onOpenTeam;
  const missingFromFolder = !!(current && recovery?.pickPrevious && missingBase && sameCorrectionChoice(missingBase, current));
  useLayoutEffect(() => {
    if (missingFromFolder && document.activeElement === document.body) openSource.current?.focus({ preventScroll: true });
  }, [missingFromFolder]);

  async function fetchGitOnce() {
    try { return await window.studio.fetchTeamProjectState(localScope); }
    catch (reason) {
      // Git may have supplied the prerequisite without the correction itself.
      // Never assume that it did, or fall back to a package on this click.
      if (!current || !gitFetch || !packet || failureText(reason) !== teamGitVersionMissing) throw reason;
      const fresh = await window.studio.teamAgentSetup(localScope);
      if (sameCorrectionChoice(current, fresh)) setGitBehind(fresh);
      return fresh;
    }
  }

  async function fetchForRuns() {
    try { return await window.studio.fetchTeamProjectState(packet ? { ...localScope, ...packet } : localScope); }
    catch (reason) {
      // The previous version may be in a separate folder. Recheck access before offering that path.
      if (!current || !recovery?.grantId || !recovery.pickPrevious ||
          reviewBaseMessage(reason, '') !== reviewBaseMessages.missing) throw reason;
      const fresh = await window.studio.teamAgentSetup(localScope);
      if (sameCorrectionChoice(current, fresh)) setMissingBase(fresh);
      return fresh;
    }
  }
  const offer = manage && current ? copyOffer(current) : undefined;
  const canShare = !!(current?.ready && current.checkoutPath && current.localCommit === current.commit);
  const [namedRevision, rememberNamedRevision] = useState<number>();
  const offeredRevision = current?.incomingCorrection?.grantId ? current.revision : undefined;
  useEffect(() => {
    if (offeredRevision !== undefined) rememberNamedRevision(offeredRevision);
    else if (current?.ready) rememberNamedRevision(undefined);
  }, [offeredRevision, current?.ready]);
  // Losing an open grant should not leave instructions to obtain the files elsewhere.
  const grantMissing = !owner && current?.corrected && !current.ready && !current.incomingCorrection &&
    !current.canManage && !required && !connected && namedRevision === current.revision;

  function actions() {
    const sourceLink = openIncoming && <button type="button" ref={openSource}
      className={recovery?.pickPrevious || !fetchable ? 'secondary-button' : 'text-button'}
      disabled={locked} onClick={openIncoming}>{t.openTeam}</button>;
    if (sourceLink && !fetchable) return sourceLink;
    if (connected) return onOpenTeam
      ? <button type="button" className="text-button" disabled={locked} onClick={onOpenTeam}>{t.openTeam}</button> : null;
    if (setup?.kind === 'unset' && !manage && onOpenTeam)
      return <button type="button" className="secondary-button" disabled={locked} onClick={onOpenTeam}>{t.openTeam}</button>;
    if (error || stalePacket || (setup?.kind === 'unset' && !manage)) {
      return <>{issue?.team && onOpenTeam &&
        <button type="button" className="secondary-button" disabled={locked} onClick={onOpenTeam}>{t.openTeam}</button>}
        <button type="button" className="secondary-button" disabled={locked}
          onClick={() => setRefresh((value) => value + 1)}>{error || stalePacket ? t.retry : t.refresh}</button></>;
    }
    if (!setup) return null;
    const cancel = <button type="button" className="text-button" disabled={locked} onClick={() => {
      if (step === 'commit') setRefresh((value) => value + 1);
      setStep('overview');
    }}>{step === 'local' ? t.back : t.cancel}</button>;
    if (step === 'local' && setup.kind === 'commit' && memberId && setup.commit && (!setup.corrected || alternate)) {
      const commit = setup.commit;
      return <>
        <button key="confirm-copy" ref={confirmCopy} type="button" className="primary-button team-setup-confirm-local"
          disabled={locked || rechecking || (choosingCopy && !canSwitch)} onClick={event => {
            if (event.detail > 1 || locked || switching.current || readingChoice.current || (choosingCopy && !canSwitch)) return;
            switching.current = true;
            void run(t.checkingVersion, async () => {
              try {
                const next = await window.studio.useLocalReviewBase({ ...scope, memberId, commit, expectedRevision: setup.revision,
                  confirmed: true, ...alternate && { expectedCheckout: alternate } });
                if (!next.ready || !next.checkoutPath || next.commit !== commit || next.localCommit !== commit
                  || next.kind !== 'commit' || next.revision !== setup.revision || next.repositoryRequired || next.repositoryName
                  || alternate && next.checkoutPath === alternate.path) throw Error();
                if (next.checkoutPath !== setup.checkoutPath || next.localCommit !== setup.localCommit) {
                  window.dispatchEvent(new Event('branchloom:team-base-changed'));
                }
                return next;
              } catch (reason) {
                if (messageOf(reason) === teamTerminalMessages.active) throw Error(t.waitTerminal);
                if (correctionObstacle(failureText(reason))?.team) throw Error(failureText(reason));
                throw Error(reviewBaseMessage(reason));
              }
            }).finally(() => { switching.current = false; });
          }}>{t.useCopy}</button>{cancel}
      </>;
    }
    if (confirming) return <>
      <button type="button" className="primary-button" disabled={locked} onClick={publish}>
        {step === 'empty' ? t.confirmEmpty : t.shareCommit}</button>
      {cancel}
    </>;
    if (manage && (setup.kind === 'unset' || step === 'change')) return <>
      {setup.kind !== 'empty' && <button type="button" className="secondary-button" disabled={locked}
        onClick={() => setStep('empty')}>{t.noCode}</button>}
      <button type="button" className="secondary-button" disabled={locked}
        onClick={() => void run(t.checkingFolder, () => window.studio.chooseTeamAgentFolder({ ...localScope, forPublication: true }), true)}>{t.gitFolder}</button>
      {step === 'change' && cancel}
    </>;
    return <>
      {recovery?.pickPrevious && sourceLink}
      {fetchable && <button key={packet ? 'personal' : 'git'} type="button" className="secondary-button" disabled={locked}
        onClick={() => void run(t.fetchingState, fetchForRuns)}>{t.fetchState}</button>}
      {gitFetch && packet && <button type="button" className="text-button" disabled={locked}
        onClick={() => void run(t.fetchingState, fetchGitOnce)}>{copy('Einmal über Git holen')}</button>}
      {!recovery?.pickPrevious && sourceLink}
      {!fetchable && !required && !connected && setup.kind === 'commit' && setup.commit && ((!setup.ready && !setup.corrected) || alternate) && setup.checkoutPath && setup.localCommit && memberId
        && typeof window.studio.useLocalReviewBase === 'function' &&
        <button key="open-copy" type="button" className="secondary-button team-setup-local" disabled={locked}
          onClick={event => {
            if (event.detail > 1) return;
            setStaleChoice(false);
            focusCopy.current = event.detail === 0;
            setCanSwitch(false);
            setStep('local');
          }}>{alternate ? t.separateCopy : t.useNew}</button>}
      {setup.kind === 'empty' && !path && <button type="button" className="secondary-button" disabled={locked}
        onClick={() => void run(t.creatingCopy, () => window.studio.prepareTeamAgentCheckout(localScope))}>
        {t.createCopy}</button>}
      {setup.kind !== 'empty' && <button type="button" className={path || fetchable ? 'text-button' : 'secondary-button'} disabled={locked}
        onClick={chooseLocal}>{t.chooseFolder}</button>}
      {manage && <button type="button" className="text-button" disabled={locked} onClick={() => setStep('change')}>{t.change}</button>}
    </>;
  }

  const ownerControls = <>
    {!missingFromFolder && fetchable && setup?.kind === 'commit' && setup.corrected && step === 'overview' &&
      <p role="status">{gitBehind && current && packet && sameCorrectionChoice(gitBehind, current)
        ? copy('Git hat die Korrektur nicht geliefert. Versuche das freigegebene Paket über „{0}“.', t.fetchState)
        : gitFetch && packet
          ? copy('„{0}“ lädt dein freigegebenes Paket. Die Dateien in deinem Ordner bleiben unverändert.', t.fetchState)
          : copy('„Neuen Stand holen“ stellt die Korrektur für künftige Agentenläufe bereit. Die Dateien in deinem Ordner bleiben unverändert.')}</p>}
    {follow && (showGit || showPackets) && <TeamStateSwitch
      follow={packetProblem ? { ...follow, problem: stalePacket ? undefined
        : packetProblem === reviewBaseMessages.missing && recovery?.pickPrevious
          ? copy('Teamstand {0} ist in diesem Ordner gerade nicht verfügbar.', recovery.revision - 1)
          : setupMessages.message(language, packetProblem) } : follow}
      disabled={locked} showGit={showGit}
      corrected={setup?.kind === 'commit' && setup.corrected}
      onChange={on => void run(on ? t.fetchingState : t.checkingFolder, () => window.studio.setTeamStateFollow({ ...localScope, on }))}
      onPackets={showPackets ? packets => {
        if (packets && !packetTarget) return;
        void run(packets ? t.fetchingState : t.checkingFolder, () => window.studio.setTeamStateFollow({
          ...localScope, on: follow.on, packets, ...(packets && { packetTarget }),
        }));
      } : undefined} />}
    {offer && memberId && <TeamCopyRecipients key={JSON.stringify([offer, current?.checkoutPath, canShare])}
      canShare={canShare} scope={{ ...scope, expectedMemberId: memberId, ...offer }} />}
    {manage && step === 'overview' && memberId && setup?.kind === 'commit' && setup.checkoutPath &&
      <GitUploadSwitch scope={{ ...scope, memberId }} />}
  </>;
  const panel = <section className="team-agent-setup" data-compact={compact}
    aria-label={compact ? t.localCopy : t.sharedVersion}>
    <div className="team-agent-summary">
      {!compact && <h3>{t.sharedVersion}</h3>}
      {staleChoice && !error && step === 'overview' && <p role="status">{resultText('Deine Auswahl gilt nicht mehr. Prüfe den aktuellen Stand vor dem Wechsel.')}</p>}
      {error ? <p className="inline-error" role="alert">{issue?.team ? resultText(issue.text) : setupMessages.message(language, error)}</p> :
        <p role="status">{busy || (required ? repository('chooseSource')
          : openIncoming && recovery?.pickPrevious ? <>
            {missingFromFolder && <>{copy('Teamstand {0} ist in diesem Ordner gerade nicht verfügbar.', recovery.revision - 1)}{' '}</>}
            {copy('Unter „Team → Mitglieder“ kannst du mit „{0}“ den Ordner für Teamstand {1} auswählen.', t.choosePrevious, recovery.revision - 1)}
          </>
          : openIncoming ? copy('Prüfe die freigegebene Kopie unter „Team → Mitglieder“.')
          : packetProblem === reviewBaseMessages.unconfirmed ? copy('Der Abruf ist noch nicht bestätigt. Dein Arbeitsordner bleibt unverändert. Prüfe den Teamstand erneut.')
          : packetProblem === reviewBaseMessages.changed ? setupMessages.message(language, packetProblem)
          : grantMissing || packetProblem === reviewBaseMessages.denied ? copy('Diese Kopie ist gerade nicht verfügbar. Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen. Bereits heruntergeladene Kopien bleiben erhalten.')
          : setup ? checkoutStatus(setup, manage, step, compact, t, alternate) : t.checkingBase)}</p>}
      {!compact && !busy && step === 'overview' && (setup?.kind === 'commit' || setup?.kind === 'host') && setup.commit && <>
        <div className="team-agent-commit">
          {connected ? <strong>{connected}</strong> : setup.kind === 'host' ? t.hostCommit : t.teamCommit}
          <ChangelogRevision key={setup.commit} hash={setup.commit} />
        </div>
        {!setup.checkoutPath && !setup.corrected && <p>{t.cloneHint}</p>}
      </>}
      {confirming && setup?.kind !== 'unset' && <p>{t.replace}</p>}
    </div>
    <div className="team-agent-options" onKeyDown={event => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
    }}>{actions()}</div>
    {!setup && memberId && (unread || error === t.offline) &&
      <StopTeamStateFollow {...scope} expectedMemberId={memberId} />}
    {ownerControls}
  </section>;

  // A different member, project, source, grant or shared version discards both the dialog and its local choice.
  if (!memberId || compact || !recovery) return panel;
  return <TeamCorrectionRecovery key={JSON.stringify([refresh, recovery, missingFromFolder])} missingFromFolder={missingFromFolder}
    preparedPanel={!recovery.grantId && current?.correctionReady && panel}
    target={recovery} scope={{ ...scope, expectedMemberId: memberId }} ownerControls={ownerControls} onReload={() => setRefresh(value => value + 1)}
    onChooseFolder={chooseLocal}
    onSelected={next => {
      // A read of the previous folder may settle before the old effect cleans up.
      checkoutSelection.current++;
      setSetup(next);
      ownChange.current = new Event('branchloom:team-base-changed');
      try { window.dispatchEvent(ownChange.current); } finally { ownChange.current = null; }
    }}>{actions()}</TeamCorrectionRecovery>;
}

export function TeamAgentStartControl({ workspaceId, projectId, member, onSaved }: TeamAgentScope & {
  member: TeamProjectMember;
  onSaved: () => void;
}) {
  const language = useUiLanguage();
  const t = teamPeopleText[language];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const granted = member.canStartAgent;

  async function toggle() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await window.studio.setTeamAgentStart({ workspaceId, projectId, memberId: member.id,
        grant: !granted, expectedRoleRevision: member.roleRevision, expectedCanStartAgent: granted });
      onSaved();
    } catch (reason) { setError(messageOf(reason, t)); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="team-agent-start" role="switch" aria-checked={granted}
      aria-label={`${t.agentStart}: ${member.displayName}`} aria-busy={busy} disabled={busy}
      title={`${t.startAction} ${member.displayName} ${granted ? t.deny : t.allow}`}
      onClick={() => void toggle()}><span aria-hidden="true" />{busy ? t.saving : t.agentStart}</button>
    {error && <span className="inline-error" role="alert">{shownFailure(language, error)}</span>}
  </>;
}
