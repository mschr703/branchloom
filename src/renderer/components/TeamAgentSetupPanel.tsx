import { useUiLanguage } from '../ui-language';
import { teamPeopleText } from './team-people-language';
import { repositoryText } from './repository-language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { TeamAgentScope, TeamAgentSetup } from '../../shared/team-agent-setup';
import { isTeamOutage } from '../../shared/team-outage';
import { reviewBaseMessage } from '../review-base-message';
import { failureText, isUnanswered } from '../failure-text';
import { validBaseCommit } from '../../shared/team-card-base';
import { teamTerminalMessages } from '../../shared/team-terminal';
import type { ReviewBaseLocal } from '../../shared/team-review-base';
import { phraseBook, shownFailure } from '../phrase-book';
import { jointMessages } from './joint-message-language';
import { ChangelogRevision } from './ChangelogInspector';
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
    {t.continueOn} <code title={setup.commit ?? undefined}>{setup.commit?.slice(0, 12)}</code> {t.continueQuestion}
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
    if (alternate) return <>{t.correctionAvailable}{version}</>;
    if (!setup.ready) {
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
  if (setup.kind === 'commit' && setup.checkoutPath && setup.localCommit && setup.localCommit !== setup.commit)
    return <>{setup.canFetch ? t.newState : t.pending}{version}</>;
  return <>{setup.checkoutPath ? t.wrongFolder : t.chooseRoot}{version}</>;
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
  const [setup, setSetup] = useState<Checkout | null>(null);
  const [step, setStep] = useState<Step>('overview');
  const [canSwitch, setCanSwitch] = useState(false);
  const switching = useRef(false);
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
  const fetchable = setup && setup.kind !== 'legacy' && !setup.corrected && setup.canFetch;
  const alternate = setup?.kind === 'commit' && (setup.ready || (setup.corrected && setup.canManage && setup.correctionReady))
    && !fetchable && !connected && !required
    && memberId && typeof window.studio.useLocalReviewBase === 'function' && setup.checkoutPath
    && Number.isSafeInteger(setup.revision) && setup.revision > 0 && validBaseCommit(setup.commit)
    && validBaseCommit(setup.localCommit) && setup.commit !== setup.localCommit
    ? { path: setup.checkoutPath, head: setup.localCommit } : undefined;
  const choosingCopy = step === 'local' && !!alternate;

  useEffect(() => {
    setCanSwitch(false);
    if (!choosingCopy || locked) return;
    const timer = window.setTimeout(() => setCanSwitch(true), 400);
    return () => window.clearTimeout(timer);
  }, [choosingCopy, locked, setup]);

  useEffect(() => {
    if (!choosingCopy || locked || !canSwitch || !focusCopy.current) return;
    focusCopy.current = false;
    if (document.activeElement === document.body) confirmCopy.current?.focus({ preventScroll: true });
  }, [choosingCopy, locked, canSwitch]);

  useLayoutEffect(() => {
    onCheckoutChange?.(busy || error ? null : path);
    return () => onCheckoutChange?.(null);
  }, [path, busy, error, onCheckoutChange]);
  useLayoutEffect(() => {
    onGrantsAvailable?.(canGrant);
    return () => onGrantsAvailable?.(false);
  }, [canGrant, onGrantsAvailable]);

  function readFailed(reason: unknown) {
    setSetup(null); setError(messageOf(reason, t)); setUnread(isUnanswered(failureText(reason)));
  }
  useEffect(() => {
    let active = true;
    setSetup(null); setStep('overview'); setError(''); setUnread(false);
    void readSetup({ workspaceId, projectId, expectedMemberId: memberId }, compact).then((value) => {
      if (active) setSetup(value);
    }).catch((reason) => { if (active) readFailed(reason); });
    return () => { active = false; };
  }, [workspaceId, projectId, compact, refresh]);

  useEffect(() => {
    const changed = () => { if (!locked && step === 'overview') setRefresh(value => value + 1); };
    window.addEventListener('branchloom:team-base-changed', changed);
    return () => window.removeEventListener('branchloom:team-base-changed', changed);
  }, [locked, step]);

  // A different device can change the project base. Never replace an open confirmation.
  useEffect(() => {
    if (step !== 'overview' || locked || !unread && (!setup || setup.kind === 'legacy' || error)) return;
    let active = true;
    let reading = false;
    const check = () => {
      if (document.hidden || reading) return;
      reading = true;
      void readSetup({ workspaceId, projectId, expectedMemberId: memberId }, compact).then((next) => {
        if (active) { setSetup(next); if (unread) { setUnread(false); setError(''); } }
      }).catch((reason) => {
        if (active) readFailed(reason);
      }).finally(() => { reading = false; });
    };
    if (unread) check();
    const timer = setInterval(check, unread ? 5_000 : 15_000);
    document.addEventListener('visibilitychange', check);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [workspaceId, projectId, compact, step, locked, setup, error, unread]);

  async function run(label: string, operation: () => Promise<Checkout | null>, share = false) {
    if (locked || !setup) return;
    setBusy(label);
    try {
      const next = await operation();
      if (!next) return;
      setSetup(next);
      // A newer base discovered during folder selection needs its own explicit change action.
      const confirm = share && next.kind !== 'legacy' && setup.kind !== 'legacy' &&
        next.revision === setup.revision && next.localCommit && next.localCommit !== next.commit;
      setStep(confirm ? 'commit' : 'overview');
    } catch (reason) {
      setError(messageOf(reason, t)); setSetup(null); setStep('overview');
    } finally { setBusy(''); }
  }

  function chooseLocal() {
    void run(t.checkingFolder, async () => {
      if (setup?.kind !== 'legacy') return window.studio.chooseTeamAgentFolder(localScope);
      const checkoutPath = await window.studio.chooseTeamMemberCheckout(scope);
      return checkoutPath ? { kind: 'legacy', checkoutPath } : null;
    });
  }

  function publish() {
    if (!manage || !setup || setup.kind === 'legacy' || (step !== 'empty' && step !== 'commit')) return;
    const commit = step === 'commit' ? setup.localCommit : null;
    if (step === 'commit' && !commit) return;
    void run(t.savingVersion, () => window.studio.publishTeamAgentBase({
      ...scope, kind: step, commit, expectedRevision: setup.revision,
      ...step === 'commit' && setup.choiceId && { choiceId: setup.choiceId },
    }));
  }

  // Whoever sets the version has nothing to get, except on a second device. On a card it only matters while the version is missing.
  const follow = step === 'overview' && !error && setup && setup.kind !== 'legacy' && !setup.corrected && setup.follow && (setup.canFetch || !compact && (setup.follow.on || !setup.canManage)) && setup.follow;
  const confirming = manage && (step === 'empty' || step === 'commit');
  function actions() {
    if (connected) return onOpenTeam
      ? <button type="button" className="text-button" disabled={locked} onClick={onOpenTeam}>{t.openTeam}</button> : null;
    if (setup?.kind === 'unset' && !manage && onOpenTeam)
      return <button type="button" className="secondary-button" disabled={locked} onClick={onOpenTeam}>{t.openTeam}</button>;
    if (error || (setup?.kind === 'unset' && !manage)) {
      return <button type="button" className="secondary-button" disabled={locked}
        onClick={() => setRefresh((value) => value + 1)}>{error ? t.retry : t.refresh}</button>;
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
          disabled={locked || (choosingCopy && !canSwitch)} onClick={event => {
            if (event.detail > 1 || locked || switching.current || (choosingCopy && !canSwitch)) return;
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
        onClick={() => void run(t.checkingFolder, () => window.studio.chooseTeamAgentFolder({ ...scope, forPublication: true }), true)}>{t.gitFolder}</button>
      {step === 'change' && cancel}
    </>;
    return <>
      {fetchable && <button type="button" className="secondary-button" disabled={locked}
        onClick={() => void run(t.fetchingState, () => window.studio.fetchTeamProjectState(localScope))}>{t.fetchState}</button>}
      {!fetchable && !required && !connected && setup.kind === 'commit' && setup.commit && ((!setup.ready && !setup.corrected) || alternate) && setup.checkoutPath && setup.localCommit && memberId
        && typeof window.studio.useLocalReviewBase === 'function' &&
        <button key="open-copy" type="button" className="secondary-button team-setup-local" disabled={locked}
          onClick={event => {
            if (event.detail > 1) return;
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

  return <section className="team-agent-setup" data-compact={compact}
    aria-label={compact ? t.localCopy : t.sharedVersion}>
    <div className="team-agent-summary">
      {!compact && <h3>{t.sharedVersion}</h3>}
      {error ? <p className="inline-error" role="alert">{setupMessages.message(language, error)}</p> :
        <p role="status">{busy || (required ? repository('chooseSource')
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
    {follow && <TeamStateSwitch follow={follow} disabled={locked} onChange={on => void run(on ? t.fetchingState : t.checkingFolder, () => window.studio.setTeamStateFollow({ ...localScope, on }))} />}
    {manage && step === 'overview' && memberId && setup?.kind === 'commit' && setup.checkoutPath && <GitUploadSwitch scope={{ ...scope, memberId }} />}
  </section>;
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
