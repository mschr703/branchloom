import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Cloud, Folder, Laptop, Plus, RefreshCw, X } from 'lucide-react';
import type { SavedTeamConnection } from '../../main/team-connection-store';
import type { AccountAction, EndedAccount, Membership, PersonalAccount } from '../../shared/personal-account';
import type { Project, StudioAPI } from '../../shared/types';
import type { SharedProjectTarget, TeamProjects } from '../use-team-projects';
import { lastProject, type LastProject } from '../last-project';
import { isTransportOutage } from '../failure-text';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { useAccountExpiry } from './useAccountExpiry';
import { teamAccessText } from './team-access-language';
import { cloudAccountError, useCloudOrigin } from './TeamCloudAccount';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';
import type { AccountTarget, AccountPage } from './AccountEntry';
import { AccountDirectory, accountTeams, type AccountTeam } from './AccountDirectory';
import { AccountBeta } from './AccountBeta';
import { AccountTeamAdmin } from './AccountTeamAdmin';
import { AccountSecurity } from './AccountSecurity';
import { AccountGithub, useGithubAccount } from './AccountGithub';
import { githubText } from './account-github-language';
import { teamAccountText } from './team-account-language';
import { PersonalEditor, PersonalInvite, PersonalLogin, ProfileFace } from './AccountProfile';
import { DevicePairing } from './DevicePairing';
import { SharePlan } from './SharePlan';
import { useTrashShareIssue } from './useTrashShareIssue';
import './account-hub.css';

type Page = AccountPage | 'manage' | 'edit' | 'publish' | 'logout' | 'confirmLocal' | 'host' | 'transfer' | 'security' | 'redeemBeta';
type Props = {
  target: AccountTarget; personal: PersonalAccount | null; replace: (value: PersonalAccount | null) => void;
  ended?: EndedAccount | null; reload: () => Promise<PersonalAccount | null>; projects: Project[]; activeId: string | null;
  activeShared?: (SharedProjectTarget & { personal: boolean }) | null;
  checked?: TeamProjects['checked'];
  connections: SavedTeamConnection[]; teamProjects: SharedProjectTarget[]; close: () => void; refresh: () => void;
  onTransferred?: (target: SharedProjectTarget) => void;
  beforeTransfer: () => boolean; onSignedOut: (workspaceIds: string[]) => void;
  onCreateLocal: (next: AccountTarget) => void; onOpenLocal: (id: string, workspaceId: string, board?: boolean, manager?: boolean) => void;
  onConnected: (workspaceId: string) => void; onOpen: (project: SharedProjectTarget, manage: boolean, manager?: boolean) => void;
};

type TrialNotice = { accountId: string; workspaceId: string; memberId: string };

function activeTrial(team: Membership) {
  return team.role === 'owner' && team.access?.kind === 'beta' && team.access.status === 'active' &&
    Date.parse(team.access.endsAt) > Date.now();
}

function confirmedTrial(account: PersonalAccount | null, accountId: string, workspaceId: string | undefined): TrialNotice | undefined {
  if (account?.account.id !== accountId) return;
  const team = account.teams.find(team => team.workspaceId === workspaceId && activeTrial(team));
  if (team) return { accountId, workspaceId: team.workspaceId, memberId: team.memberId };
}

type Invited = { workspaceId: string; projectName: string };
type Destination = Omit<LastProject, 'projectId'> & { projectId?: string; done?: string };
/** Where an accepted invitation leads. Without one clear project the person chooses from the list. */
function invitedTo(account: PersonalAccount | null, { workspaceId, projectName }: Invited): Destination | null {
  const team = account?.teams.find(row => row.workspaceId === workspaceId);
  if (!team) return null;
  const matches = team.projects.length === 1 ? team.projects : team.projects.filter(item => item.name === projectName);
  return { workspaceId, memberId: team.memberId, projectId: matches.length === 1 ? matches[0]!.id : undefined };
}

export function AccountHub({ target, personal, ended, replace, reload, projects, activeId, activeShared, checked, connections, teamProjects, close,
  refresh, beforeTransfer, onSignedOut, onTransferred, onCreateLocal, onOpenLocal, onConnected, onOpen }: Props) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const modal = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<Page>(target.page);
  const [projectId, setProjectId] = useState(target.projectId ?? '');
  const [code, setCode] = useState(target.code ?? '');
  const [connectingDevice, setConnectingDevice] = useState(false);
  const [selected, setSelected] = useState<AccountTeam | null>(null);
  const [adminStart, setAdminStart] = useState('');
  const accountGeneration = useRef(0);
  const directoryGeneration = useRef(0);
  const [host, setHost] = useState('');
  const [local, setLocal] = useState<Awaited<ReturnType<StudioAPI['localTeamDirectory']>>>([]);
  const [localFailed, setLocalFailed] = useState(false);
  const localRead = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loginMode, setLoginMode] = useState<'unknown' | 'legacy' | 'personal'>('unknown');
  const [busy, setBusy] = useState(false);
  const [acceptingAs, setAcceptingAs] = useState<string>();
  const inFlight = useRef(false);
  // A directory refresh can replace a personal error with a device error on the same page.
  const [error, setError] = useState<string | { personal: string }>('');
  const pendingTrial = useRef<{ accountId: string; workspaceId: string } | null>(null);
  const clearError = useCallback(() => { pendingTrial.current = null; setError(''); }, []);
  const [notice, setNotice] = useState<string | TrialNotice>('');
  // The account that just joined. Its project opens next, so the team list would only flash by.
  const [entering, setEntering] = useState<string>();
  const origin = useCloudOrigin(true);
  const teams = accountTeams(local, personal, connections, teamProjects, origin, checked);
  const owners = teams.filter(team => team.role === 'owner' && team.source !== 'remote' &&
    (!connectingDevice || team.source === 'local'));
  const person = personal?.account;
  const opening = entering !== undefined && entering === person?.id;
  const changedDuringJoin = acceptingAs !== undefined && acceptingAs !== person?.id;
  const github = useGithubAccount(person?.id);
  const previousPerson = useRef(person?.id);
  const project = projects.find(p => p.id === projectId);
  const trashIssue = useTrashShareIssue(page === 'confirmLocal' ? project?.id : undefined, language);
  const available = localFailed ? [] : projects.filter(p => !local.some(team => team.projects.some(localProject => localProject.id === p.id)));
  const [attempt, setAttempt] = useState(0);
  const [accountOffline, setAccountOffline] = useState(false);
  const staleTrial = typeof notice !== 'string' && (accountOffline || person?.id !== notice.accountId ||
    !teams.some(team => team.source === 'personal' && team.workspaceId === notice.workspaceId &&
      team.memberId === notice.memberId && activeTrial(team)));
  useLayoutEffect(() => {
    if (staleTrial) setNotice('');
  }, [staleTrial]);
  const [localOnly, setLocalOnly] = useState(target.page === 'localTeam' || target.page === 'devices');
  function requestDirectory(deviceOnly = false) {
    setLocalOnly(deviceOnly);
    setAttempt(v => v + 1);
  }
  const [betaLogin, setBetaLogin] = useState(false);
  const [pending, setPending] = useState<Awaited<ReturnType<StudioAPI['pendingTeamTransfers']>>>([]);
  useEffect(() => {
    if (page !== 'share') return;
    let live = true;
    void window.studio.pendingTeamTransfers?.().then(rows => { if (live) setPending(rows); })
      .catch(() => { if (live) setError(a.offline); });
    return () => { live = false; };
  }, [page, a.offline]);
  const matches = (id: string, team: AccountTeam) => {
    const row = pending.find(p => p.projectId === id);
    return !row || (row.workspaceId === team.workspaceId && row.expectedMemberId === team.memberId);
  };
  const waiting = pending.some(p => p.projectId === projectId);
  const go = useCallback((next: Page) => {
    directoryGeneration.current++;
    pendingTrial.current = null;
    setError(''); setNotice('');
    setPage(next);
    if (next === 'teams' || next === 'redeemBeta') setBetaLogin(false);
    if (next === 'teams') {
      setConnectingDevice(false); setCode(''); setHost(''); setProjectId(''); setSelected(null);
    }
  }, []);
  useLayoutEffect(() => {
    accountGeneration.current++;
    return () => { accountGeneration.current++; };
  }, [person?.id]);
  useLayoutEffect(() => () => { directoryGeneration.current++; },
    [page, person?.id, selected?.source, selected?.workspaceId, selected?.memberId]);
  useLayoutEffect(() => {
    const previous = previousPerson.current;
    previousPerson.current = person?.id;
    if (!previous || previous === person?.id) return;
    setEntering(undefined);
    reopen.current = null;
    if (page === 'teams') setNotice('');
    setError(current => typeof current === 'string' ? current : '');
    if (changedDuringJoin || entering !== undefined || selected?.source === 'personal' || page === 'security' || page === 'github' ||
        page === 'logout' || page === 'redeemBeta') go('teams');
  }, [person?.id, selected, page, go, changedDuringJoin, entering]);
  useLayoutEffect(() => {
    if (page !== 'manage' || !selected || selected.source === 'local') return;
    const current = checked?.get(selected.workspaceId);
    if ((current !== undefined && (!current || current.memberId !== selected.memberId || current.role !== 'owner')) ||
        (selected.source === 'personal' && !personal?.teams.some(team => team.workspaceId === selected.workspaceId &&
          team.memberId === selected.memberId && team.role === 'owner'))) {
      go('teams'); setError(t('changed'));
    }
  }, [checked, selected, page, personal, go, language]);
  const onCode = (value: string) => { setCode(value); go(person ? 'join' : 'login'); };
  const errorMessage = (reason: unknown) => {
    if (page === 'redeemBeta') {
      if (String(reason).includes('CLOUD_LIMIT')) return t('betaLimit');
      if (String(reason).includes('CLOUD_UNAVAILABLE')) return t('betaRetry');
      if (String(reason).includes('CLOUD_INVALID')) return t('betaUnavailable');
    }
    if (String(reason).includes('CLOUD_NAME')) return t('exists');
    if (page === 'join' && code && String(reason).includes('CLOUD_CONFLICT')) return t('inviteConflict');
    if (String(reason).includes('CLOUD_INVITE_GITHUB')) return githubText(language)('inviteLost');
    if (/CLOUD_CONFLICT|CLOUD_EXPIRED/.test(String(reason))) return t('changed');
    // Advice about creating an account is only for someone without a session.
    if (person && (String(reason).includes('CLOUD_UNAVAILABLE') || isTransportOutage(String(reason)))) return a.offline;
    return cloudAccountError(reason, page === 'login', false, language);
  };
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (modal.current) modal.current.scrollTop = 0;
  }, [page]);
  // Access is checked separately. Do not interrupt a form or refresh unrelated directories at expiry.
  const accessRead = useRef(0);
  useLayoutEffect(() => () => { accessRead.current++; }, [attempt, page, personal, reload]);
  useAccountExpiry(page === 'teams' && !loading && !localOnly ? personal : null, () => {
    // The timer still hides expired actions offline. Leave reconnection to the user.
    if (accountOffline) return;
    const read = ++accessRead.current;
    void reload().catch(() => {
      if (read !== accessRead.current) return;
      setAccountOffline(true);
      setError(localFailed ? t('directoriesError') : a.offline);
    });
  });
  // Refreshes follow the current page. An abandoned invitation must not restart sign-in.
  const followAccount = useEffectEvent((current: PersonalAccount | null) => {
    if (current && (page === 'login' || page === 'register')) go('teams');
    if (!current && ((page === 'join' && code) || page === 'github')) go('login');
  });
  useEffect(() => {
    let live = true;
    const read = ++localRead.current;
    setLoading(true);
    setError('');
    void Promise.allSettled([window.studio.localTeamDirectory?.() ?? Promise.resolve([]),
      localOnly ? Promise.resolve(null) : reload()]).then(([localResult, account]) => {
      if (!live) return;
      const failed = localResult.status === 'rejected';
      if (read === localRead.current) {
        setLocal(failed ? [] : localResult.value);
        setLocalFailed(failed);
      }
      if (!localOnly) setAccountOffline(account.status === 'rejected');
      if (!localOnly && account.status === 'fulfilled') followAccount(account.value);
      if (failed) setError(t(account.status === 'rejected' ? 'directoriesError' : 'localDirectoryError'));
      else if (account.status === 'rejected') setError(a.offline);
      setLoading(false);
    });
    return () => { live = false; };
  }, [attempt, localOnly, reload, a]);
  // A new account is read on its own. This only follows a requested refresh.
  useEffect(() => { if (attempt && !localOnly) github.reload(); }, [attempt, localOnly]);

  useEffect(() => {
    if (loading || (page !== 'login' && page !== 'register') || loginMode !== 'unknown') return;
    let live = true;
    void (window.studio.personalAccountSupported?.() ?? Promise.resolve(false)).then(ok => {
      if (live) setLoginMode(ok ? 'personal' : 'legacy');
    }).catch(reason => {
      if (live) setError(String(reason).includes('CLOUD_VERSION') ? a.versionMismatch : a.offline);
    });
    return () => { live = false; };
  }, [page, loginMode, a, loading, attempt]);

  async function run(work: () => Promise<void>, done = '', generation?: number): Promise<boolean> {
    if (inFlight.current || busy) return false;
    inFlight.current = true;
    setBusy(true); setError(''); setNotice(done);
    try { await work(); return true; }
    catch (e) {
      if (generation === undefined) setError(errorMessage(e));
      else if (generation === accountGeneration.current) setError({ personal: errorMessage(e) });
      return false;
    } finally { inFlight.current = false; setBusy(false); }
  }

  // Only a deliberate confirmation may redeem a code. Refresh reads the current account and keeps the preview.
  function retry() {
    const trial = pendingTrial.current;
    if (page !== 'redeemBeta' || !trial || trial.accountId !== person?.id) {
      requestDirectory(page === 'localTeam' || page === 'devices' || page === 'host');
      return;
    }
    const generation = accountGeneration.current;
    void run(async () => {
      const current = await reload().catch(() => undefined);
      if (generation !== accountGeneration.current || pendingTrial.current !== trial) return;
      if (current === undefined) { setError(t('betaRetry')); return; }
      if (!current || current.account.id !== trial.accountId) { go('teams'); return; }
      setAccountOffline(false);
      const confirmed = confirmedTrial(current, trial.accountId, trial.workspaceId);
      if (!confirmed) { setError(t('betaUnconfirmed')); return; }
      go('teams');
      setNotice(confirmed);
    });
  }

  function submit(action: AccountAction, challenge?: () => void, trialWorkspaceId?: string, invited?: Invited) {
    if (action.action === 'logout' && !beforeTransfer()) return Promise.resolve(false);
    return run(async () => {
      const generation = accountGeneration.current;
      pendingTrial.current = null;
      const isInvitation = action.action === 'accept' || action.action === 'activateBeta';
      if (action.action === 'accept') setAcceptingAs(action.accountId);
      let result;
      try { result = await window.studio.personalAccount(action); }
      catch (reason) {
        if (isInvitation && generation !== accountGeneration.current) return;
        if (action.action === 'activateBeta' && trialWorkspaceId && String(reason).includes('CLOUD_UNAVAILABLE'))
          pendingTrial.current = { accountId: action.accountId, workspaceId: trialWorkspaceId };
        if (action.action !== 'login' || !challenge || !/\bCLOUD_MFA\b/.test(String(reason))) throw reason;
        challenge(); return;
      } finally {
        if (action.action === 'accept') setAcceptingAs(undefined);
      }
      if (isInvitation && generation !== accountGeneration.current) return;
      const trial = action.action === 'activateBeta' && confirmedTrial(result, action.accountId, trialWorkspaceId);
      if (action.action === 'activateBeta' && !trial) {
        if (trialWorkspaceId) pendingTrial.current = { accountId: action.accountId, workspaceId: trialWorkspaceId };
        setError(t('betaUnconfirmed'));
        return;
      }
      replace(result);
      setAccountOffline(false);
      if (action.action === 'logout') {
        onSignedOut(connections.filter(c => c.personal).map(c => c.workspaceId));
        close(); return;
      }
      if ((action.action === 'login' || action.action === 'register') && betaLogin) go('redeemBeta');
      else if ((action.action === 'login' || action.action === 'register') && code) go('join');
      else if ((action.action === 'login' || action.action === 'register') && projectId) go('share');
      else if ((action.action === 'login' || action.action === 'register') && target.page === 'github') go('github');
      else {
        go('teams');
        if (action.action === 'login') reopen.current = lastProject();
        if (action.action === 'share') setNotice(t('published'));
        if (action.action === 'accept') {
          const to = invited ? invitedTo(result, invited) : null;
          reopen.current = to && { ...to, done: a.joined };
          if (to?.projectId) setEntering(action.accountId);
          setNotice(a.joined);
        }
        if (trial) setNotice(trial);
      }
    });
  }

  async function connect(team: AccountTeam) {
    if (team.source !== 'personal') return;
    if (!person) throw new Error('CLOUD_EXPIRED');
    try {
      await window.studio.openMembership({ accountId: person.id, workspaceId: team.workspaceId, expectedMemberId: team.memberId });
    } catch (reason) {
      // Keep using the exact current session when a running agent prevents exchanging its token.
      if (String(reason).includes('CLOUD_ACTIVE') && connections.some(c => c.personal && c.memberId === team.memberId &&
          c.workspaceId === team.workspaceId && c.coordinatorUrl === origin + '/cloud')) return;
      throw reason;
    }
    refresh();
  }

  function updateDirectory(team: AccountTeam) {
    const generation = ++directoryGeneration.current;
    const current = () => generation === directoryGeneration.current;
    refresh();
    void window.studio.teamWorkspace(team.workspaceId).then(state => {
      if (!current()) return;
      if (state.member.id !== team.memberId || state.member.workspaceId !== team.workspaceId ||
          state.member.revokedAt || state.member.role !== 'owner') throw Error('CLOUD_CONFLICT');
      setSelected(old => old?.workspaceId === team.workspaceId && old.memberId === team.memberId
        ? { ...old, projects: state.projects.filter(p => !p.archived).map(({ id, name }) => ({ id, name })) } : old);
    }).catch(() => { if (current()) { go('teams'); setError(t('changed')); } });
    if (team.source === 'personal') void reload().catch(() => { if (current()) setError(a.offline); });
  }

  function open(team: AccountTeam, id?: string, area?: 'members' | 'manager', done?: string) {
    const generation = accountGeneration.current;
    return run(async () => {
      if (team.source === 'local') {
        if (!id) {
          const rows = await window.studio.localTeamDirectory().catch(() => null);
          if (generation !== accountGeneration.current) return;
          if (!rows) {
            setLocal([]); setLocalFailed(true); setError(t('localDirectoryError')); return;
          }
          const current = rows.find(row => row.workspaceId === team.workspaceId);
          if (!current?.projects.length) throw new Error('CLOUD_CONFLICT');
          setAdminStart(current.projects.find(p => p.id === activeId)?.id ??
            (current.projects.length === 1 ? current.projects[0]!.id : ''));
          setSelected({ ...team, projects: current.projects }); go('manage'); return;
        }
        const link = await window.studio.teamProjectLink(id);
        if (generation !== accountGeneration.current) return;
        if (link?.workspaceId !== team.workspaceId) throw new Error('CLOUD_CONFLICT');
        onOpenLocal(id, team.workspaceId, !area, area === 'manager'); return;
      }
      await connect(team);
      if (generation !== accountGeneration.current) return;
      const state = await window.studio.teamWorkspace(team.workspaceId);
      if (generation !== accountGeneration.current) return;
      if (((!id || area) && state.member.role !== 'owner') || state.member.id !== team.memberId || state.member.workspaceId !== team.workspaceId || state.member.revokedAt)
        throw new Error('CLOUD_CONFLICT');
      if (!id) {
        const projects = state.projects.filter(p => !p.archived).map(({ id, name }) => ({ id, name }));
        const sameTeam = activeShared?.workspaceId === team.workspaceId;
        const sameMember = sameTeam && activeShared.expectedMemberId === team.memberId &&
          activeShared.personal === (team.source === 'personal');
        setAdminStart(sameTeam ? (sameMember && !activeShared.archived && projects.some(p => p.id === activeShared.projectId)
          ? activeShared.projectId : '') : state.projects.length === 1 ? projects[0]?.id ?? '' : '');
        setSelected({ ...team, projects });
        go('manage'); return;
      }
      const active = state.projects.find(p => p.id === id && !p.archived);
      if (!active) throw new Error('CLOUD_CONFLICT');
      onOpen({ workspaceId: team.workspaceId, projectId: active.id, expectedMemberId: team.memberId,
        workspaceName: state.workspaceName, projectName: active.name }, !!area, area === 'manager');
    }, done, team.source === 'personal' ? generation : undefined);
  }

  // Signing in leads back to where the person was, joining to the project of the invitation.
  // Without that project the team list stays open.
  const reopen = useRef<Destination | null>(null);
  useEffect(() => {
    const to = reopen.current;
    if (busy || !person || !to) return;
    reopen.current = null;
    const team = teams.find(row => row.source === 'personal' && row.workspaceId === to.workspaceId && row.memberId === to.memberId);
    if (team?.projects.some(item => item.id === to.projectId))
      void open(team, to.projectId, undefined, to.done).then(() => setEntering(undefined));
    // A new team is connected in any case, or its projects would stay out of the start page.
    else {
      setEntering(undefined);
      if (team && to.done) void run(() => connect(team), to.done, accountGeneration.current);
    }
  }, [busy, person?.id]);

  function choose(team: AccountTeam) {
    if (team.source === 'local') { setSelected(team); go('confirmLocal'); return; }
    if (beforeTransfer()) void run(async () => { await connect(team); setSelected(team); go('transfer'); });
  }

  function linked(workspaceId: string) {
    if (!project) return;
    if (connectingDevice) {
      setHost(workspaceId); refresh(); go('host');
      const read = ++localRead.current;
      void window.studio.localTeamDirectory().then(rows => {
        if (read === localRead.current) { setLocal(rows); setLocalFailed(false); }
      }).catch(() => {
        if (read !== localRead.current) return;
        setLocal([]); setLocalFailed(true); setError(t('localDirectoryError'));
      });
    }
    else onOpenLocal(project.id, workspaceId);
  }

  function back() {
    if (connectingDevice && (page === 'share' || page === 'host')) {
      setConnectingDevice(false); setSelected(null); setHost(''); go('devices'); return;
    }
    if (page === 'confirmLocal' || page === 'transfer' || (page === 'localTeam' && project)) {
      setSelected(null); go('share'); return;
    }
    go('teams');
    requestDirectory();
  }

  const title = opening ? t('join') : page === 'teams' ? t('profileTeams') : page === 'publish' ? t('publish') :
    page === 'host' ? t('devices') : page === 'confirmLocal' || page === 'transfer' ? t('share') :
    page === 'security' ? teamAccountText[language].security : page === 'github' ? githubText(language)('title') : t(page);

  function content() {
    if (loading) return <p role="status">{t('checking')}</p>;
    if (opening) return <p role="status">{t('opening')}</p>;
    const showOffers = !!origin && !accountOffline && (!error || localFailed);
    if (page === 'redeemBeta') return person ?
      <AccountBeta key={person.id} profile={person} origin={origin} busy={busy}
        submit={(action, workspaceId) => submit(action, undefined, workspaceId)}
        clearError={clearError} join={invitation => { if (invitation) onCode(invitation); else go('join'); }} /> :
      <div className="account-form">
        <p>{t('betaSignIn')}</p>
        <button type="button" className="primary-button" onClick={() => { setBetaLogin(true); go('login'); }}>{t('login')}</button>
        <button type="button" className="text-button" onClick={() => { setBetaLogin(true); go('register'); }}>{t('register')}</button>
      </div>;
    if (page === 'login' || page === 'register') {
      if (loginMode === 'unknown') return error ? null : <p role="status">{t('checking')}</p>;
      if (betaLogin && loginMode === 'legacy') return <p role="alert">{t('betaUnavailable')}</p>;
      if (loginMode === 'legacy') return <>
        <p>{t('legacy')}</p>
        <TeamWorkspaceSettings mode="start" joinOnly startLogin={page === 'login'} onBusyChange={setBusy}
          onConnectionChange={onConnected} onSignedOut={refresh} />
      </>;
      return <PersonalLogin key={page} busy={busy} submit={submit} register={page === 'register'} known={ended?.username}
        invited={!!code}
        reset={input => run(async () => {
          const result = await window.studio.personalMfa(input);
          if (result.action !== 'reset') throw new Error('CLOUD_INVALID');
        })} clearError={clearError} change={() => go(page === 'login' ? 'register' : 'login')} />;
    }
    if (page === 'manage' && selected) {
      const verified = selected.source !== 'local' && checked?.get(selected.workspaceId)?.memberId === selected.memberId;
      const team = verified ? { ...selected, projects: teamProjects
        .filter(p => p.workspaceId === selected.workspaceId && p.expectedMemberId === selected.memberId && !p.archived)
        .map(p => ({ id: p.projectId, name: p.projectName })) } : selected;
      return <AccountTeamAdmin team={team} busy={setBusy} initialProjectId={adminStart}
        onChanged={() => updateDirectory(selected)} open={(id, area) => open(selected, id, area)}
        add={() => { setProjectId(''); go('share'); }} />;
    }
    if (page === 'security') return person
      ? <AccountSecurity accountId={person.id} busy={setBusy} />
      : <p role="alert">{teamAccountText[language].sessionExpired}</p>;
    if (page === 'github') return person
      ? <AccountGithub key={person.id} accountId={person.id} github={github} busy={setBusy} />
      : <p role="alert">{teamAccountText[language].sessionExpired}</p>;
    if (page === 'edit' && person) return <PersonalEditor key={person.id + '/' + person.revision} profile={person} submit={submit} busy={busy} />;
    if (page === 'logout' && person) return <div className="account-form"><p>{t('confirmLogout')}</p>
      <button type="button" className="primary-button" onClick={() => void submit({ action: 'logout', accountId: person.id })}>{t('logout')}</button></div>;
    if (page === 'publish' && person && selected) return <div className="account-form">
      <div className="account-line"><ProfileFace name={person.displayName} photo={person.picture} />
        <strong>{person.displayName}</strong> → <bdi>{selected.label ?? selected.workspaceName}</bdi></div>
      <p>{t('confirmPublish')}</p>
      <button type="button" className="primary-button" onClick={() => void submit({ action: 'share', accountId: person.id,
        workspaceId: selected.workspaceId, expectedRevision: person.revision })}>{t('publish')}</button>
    </div>;
    // Do not inspect a submitted code again under the replacement account.
    if (page === 'join' && changedDuringJoin) return null;
    if (page === 'join') return person && code ?
      <PersonalInvite key={person.id + '/' + person.revision} profile={person} code={code} github={github} busy={busy} onBusy={setBusy}
        submit={(action, invited) => submit(action, undefined, undefined, invited)}
        showTeams={() => { go('teams'); requestDirectory(); }}
        clearError={clearError} back={() => { setCode(''); setError(''); }} /> :
      <TeamWorkspaceSettings mode="start" joinOnly onAccountCode={onCode} onBusyChange={setBusy}
        onRedeemBeta={showOffers ? () => go('redeemBeta') : undefined}
        onConnectionChange={onConnected} onSignedOut={refresh} />;
    if (page === 'devices') return <DevicePairing projects={projects} activeId={activeId} busy={setBusy}
      resumeHosting={target.resumeHosting}
      join={() => go('join')} add={() => onCreateLocal({ page: 'devices', resumeHosting: true })} local={id => { setProjectId(id); setConnectingDevice(true); go('share'); }} />;
    if (page === 'host' && project && host) return <>
      <h3>{project.name}</h3><TeamWorkspaceSettings mode="invite" projectId={project.id} projectName={project.name} workspaceId={host}
        deviceOnly onBusyChange={setBusy} /></>;
    if (page === 'localTeam' && project) return <TeamWorkspaceSettings projectId={project.id} projectName={project.name}
      mode="start" createOnly onBusyChange={setBusy} onConnectionChange={linked} />;
    if (page === 'confirmLocal' && selected && project) return <div className="account-form">
      <strong>{project.name} → {selected.label ?? selected.workspaceName}</strong>
      <small className="account-path"><bdi>{project.path}</bdi></small><p>{a.attachHelp}</p><p>{t('awake')}</p>
      {trashIssue && <p role="status">{trashIssue}</p>}
      <button className="primary-button" type="button" disabled={!!trashIssue} onClick={() => void run(async () => {
        await window.studio.addProjectToTeamWorkspace({ projectId: project.id, workspaceId: selected.workspaceId });
        linked(selected.workspaceId);
      })}>{a.confirmAdd}</button>
    </div>;
    if (page === 'transfer' && selected && project) return <SharePlan team={selected} project={project}
      onStopped={() => { setSelected(null); setPending(rows => rows.filter(p => p.projectId !== project.id));
        go('share'); setNotice(t('stopped')); }}
      busy={setBusy} onOpen={target => onTransferred ? onTransferred(target) : onOpen(target, false)} />;
    if (page === 'share') return !project ? <div className="account-form">
      <h3>{t('choose')}{selected ? ' · ' + (selected.label ?? selected.workspaceName) : ''}</h3>
      {available.map(p => <button key={p.id} type="button" className="account-project"
        onClick={() => { setProjectId(p.id); if (selected && matches(p.id, selected)) choose(selected); else setSelected(null); }}>
        <Folder size={17} /><span className="account-primary"><strong>{p.name}</strong>
          <small className="account-path"><bdi>{p.path}</bdi></small>
          {pending.some(row => row.projectId === p.id) && <small>{t('checkRequest')}</small>}
        </span><ChevronRight size={16} /></button>)}
      <button className="text-button" type="button" onClick={() => onCreateLocal({ page: 'share', preferredTeamId: selected?.workspaceId })}><Plus size={16} />{a.addProject}</button>
    </div> : <div className="account-form">
      <h3>{project.name}</h3><small className="account-path"><bdi>{project.path}</bdi></small>
      <p>{waiting ? t('pending') : connectingDevice ? t('awake') : t('privacy')}</p>
      {owners.filter(team => matches(project.id, team)).sort((a,b) => Number(b.workspaceId === target.preferredTeamId) - Number(a.workspaceId === target.preferredTeamId))
        .map(team => <button className="account-project" type="button" key={team.workspaceId} data-workspace-id={team.workspaceId} onClick={() => choose(team)}>
        {team.source === 'local' ? <Laptop size={18} /> : <Cloud size={18} />}
        <span className="account-primary"><strong>{team.label ?? team.workspaceName}</strong>
          <small>{team.source === 'local' ? t('onDevice') : 'Cloud'} · {t('owner')}</small></span><ChevronRight size={16} /></button>)}
      {!person && !connectingDevice && !owners.some(team => team.source === 'cloud') &&
        <button type="button" className="secondary-button" onClick={() => go('login')}><Cloud size={16} />{t('login')}</button>}
      {!waiting && <button type="button" className="text-button" onClick={() => go('localTeam')}><Plus size={16} />{t('localTeam')}</button>}
    </div>;
    return <AccountDirectory personal={personal} github={github.status} teams={teams} go={go} open={open}
      accountOffline={accountOffline} localFailed={localFailed} canRedeem={showOffers}
      showCloudBeta={showOffers && !personal?.inactiveOwnedTeams?.length && !owners.some(team => team.source !== 'local') &&
        !connections.some(row => !row.personal && row.role === 'owner' && row.coordinatorUrl === origin + '/cloud')}
      add={team => { setSelected(team); setProjectId(''); go('share'); }}
      publish={team => { setSelected(team); go('publish'); }} signedOut={() => { refresh(); close(); }} />;
  }

  return <dialog className="account-hub" aria-labelledby="account-heading" ref={modal}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header>
      {page !== 'teams' && <button className="icon-button" disabled={busy} type="button" onClick={back} aria-label={t('back')}><ArrowLeft size={18} /></button>}
      <h2 id="account-heading">{title}</h2>
      {page === 'teams' && !opening && <button className="icon-button" disabled={busy || loading} type="button" aria-label={a.refresh}
        onClick={() => { refresh(); requestDirectory(); }}><RefreshCw size={16} /></button>}
      <button className="icon-button" disabled={busy} type="button" onClick={close} aria-label={a.close}><X size={19} /></button>
    </header>
    {error && <div className="account-line"><p className="inline-error" role="alert">{typeof error === 'string' ? error : error.personal}</p>
      <button type="button" className="text-button" disabled={busy} onClick={retry}>{a.refresh}</button></div>}
    {notice && !staleTrial && <p className="inline-note" role="status">{typeof notice === 'string' ? notice : t('betaActive')}</p>}
    <fieldset disabled={busy} aria-busy={busy}>{content()}</fieldset>
  </dialog>;
}
