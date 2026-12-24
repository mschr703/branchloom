import { useLayoutEffect, useState } from 'react';
import { GitBranch, X } from 'lucide-react';
import { needsOwnConsent, plannedAccess, plannedFor, type GitIdentity, type ProjectRepository, type RepoAccess, type RepoChoice,
  type RepoGrant, type RepoScope, type RepoStanding, type RepoTarget, type RepoView } from '../../shared/project-repositories';
import { choosable, needText, offeredTo, planOf, RepositoryState, withoutGrant } from './RepositoryPlan';
import { filled } from './repository-language';
import { useRepositories, type RepositorySession } from './useRepositories';
import { memberGithubDiffers, validGithubLogin, type MemberGithub } from '../../shared/account-github';
import { githubText } from './account-github-language';
import { teamFailure } from '../team-failure';
import { useUiLanguage } from '../ui-language';

type Member = { memberId: string; displayName: string };
type Person = { id: string; displayName: string; planningOnly?: boolean;
  /** The account this person confirmed in their profile. A service that needs it says so in advance. */
  github?: MemberGithub; needsGithub?: boolean };
type Reviewed = { user: GitIdentity; choices: RepoChoice[] };
const sameTarget = (a: RepoTarget, b: RepoTarget) => JSON.stringify(a) === JSON.stringify(b);
function grantsFor(view: RepoView | undefined, target: RepoTarget) {
  return view?.grants.filter(g => g.status !== 'removed' &&
    ('memberId' in target ? g.memberId === target.memberId : g.inviteId === target.inviteId)) ?? [];
}

/** A choice that the rule never foresaw for this person, or something private, needs a second look of its own. */
function apartFor(view: RepoView | undefined, plan: Reviewed | undefined, memberId: string) {
  return (view?.repositories ?? []).filter(repo => plan?.choices.some(choice => choice.repositoryId === repo.id) &&
    needsOwnConsent(repo, planOf(view, repo.id), memberId));
}

function AccessSelection({ session, teamBusy, review, confirmed, apart, onApart, onConfirm, onReview, cancel, send, member, github }: {
  session: RepositorySession; teamBusy: boolean; review?: Reviewed; confirmed: boolean; member: Member; github?: MemberGithub;
  apart: string[]; onApart: (repositoryIds: string[]) => void; onConfirm: (checked: boolean) => void; onReview: (plan?: Reviewed) => void; cancel: () => void; send: () => void;
}) {
  const { t, view, run, pending } = session;
  const language = useUiLanguage();
  const [login, setLogin] = useState(github?.login ?? '');
  const [unverified, setUnverified] = useState('');
  const person = view?.people?.find(item => item.id === member.memberId);
  // The rule only fills in the form. Nothing is sent before the owner has reviewed it.
  const [access, setAccess] = useState<Record<string, RepoAccess | ''>>(() => Object.fromEntries((view?.repositories ?? [])
    .map(repo => [repo.id, person && plannedAccess(repo, planOf(view, repo.id), person) || ''])));
  const busy = teamBusy || !!pending;
  const userName = login.trim().replace(/^@/, '');
  const repos = view ? offeredTo(view, member.memberId) : [];
  const choices = repos.flatMap(repo => {
    const permission = access[repo.id];
    return permission ? [{ repositoryId: repo.id, revision: repo.revision, access: permission,
      ...(view?.plans && { plan: planOf(view, repo.id)?.revision ?? 0 }) }] : [];
  });
  const separate = apartFor(view, review, member.memberId);
  const selected = (repo: ProjectRepository) => review?.choices.find(choice => choice.repositoryId === repo.id);
  async function check() {
    const result = await run({ action: 'user', login: userName });
    if (!result?.user || result.user.login.toLowerCase() !== userName.toLowerCase()) setUnverified(t('userError'));
    else if (github && result.user.id !== github.id) setUnverified(teamFailure(memberGithubDiffers, language));
    else {
      setUnverified('');
      onReview({ user: result.user, choices });
    }
  }
  return <div className="repo-stack">
    <div className="repo-line"><strong>{t('access')} · <bdi>{member.displayName}</bdi></strong>
      <button type="button" className="text-button" disabled={busy} onClick={cancel}><X size={14} aria-hidden />{t('cancel')}</button>
    </div>
    {review ? <strong>@{review.user.login} <small>GitHub ID {review.user.id}</small></strong>
      : <label>{t('loginName')}<input autoComplete="off" autoFocus spellCheck={false} value={login} maxLength={40}
        onChange={event => { setUnverified(''); setLogin(event.currentTarget.value); }} disabled={busy} placeholder="@username" /></label>}
    {unverified && <small className="repo-alert" role="alert">{unverified}</small>}
    {repos.map(repo => {
      const confirmedChoice = selected(repo);
      if (review && !confirmedChoice) return null;
      const plan = planOf(view, repo.id), options = view ? choosable(view, repo, member.memberId) : [];
      return <div key={repo.id} className="repo-choice">
        <div className="repo-stack"><strong>{repo.fullName}</strong>
          <small>{t(repo.visibility)}{plan && ' · ' + t(needText[plan.need])}</small></div>
        {!confirmedChoice && !options.length ? <small>{filled(t('onlyReads'), { name: member.displayName })}</small>
          : confirmedChoice ? <strong>{t(confirmedChoice.access)}</strong>
          : <select value={access[repo.id] ?? ''} disabled={busy} aria-label={t('access') + ' · ' + repo.fullName}
            onChange={event => setAccess({ ...access, [repo.id]: event.currentTarget.value as RepoAccess | '' })}>
            <option value="">{t('none')}</option>
            {options.map(value => <option key={value} value={value}>{t(value)}</option>)}
          </select>}
      </div>;
    })}
    {repos.some(r => r.ownerType === 'User' && r.visibility !== 'public' && (review ? selected(r) : access[r.id])) &&
      <small>{t('personal')}</small>}
    {review ? <>
      <small>{t('memberHint')}</small>
      <button type="button" className="text-button" disabled={busy} onClick={() => onReview()}>{t('editInvite')}</button>
      <label className="repo-check"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => onConfirm(event.currentTarget.checked)} />{t('confirmUser')}</label>
      {separate.map(repo => <label key={repo.id} className="repo-check"><input type="checkbox" checked={apart.includes(repo.id)} disabled={busy}
        onChange={event => onApart(event.currentTarget.checked ? [...apart, repo.id] : apart.filter(id => id !== repo.id))} />
        {filled(t(planOf(view, repo.id)?.need === 'private' ? 'apartChosen' : 'apartPrivate'), { repo: repo.fullName, name: member.displayName })}</label>)}
      <button type="button" className="secondary-button" disabled={!confirmed || busy || !unchanged(view, review) ||
        separate.some(repo => !apart.includes(repo.id))} onClick={send}>{t('send')}</button>
    </> : <button type="button" className="secondary-button" disabled={busy || !choices.length || !validGithubLogin(userName)}
      onClick={() => void check()}>{t('review')}</button>}
  </div>;
}

function GrantList({ grants, session }: { grants: Array<RepoGrant & RepoStanding>; session: RepositorySession }) {
  const { t, view } = session;
  return <>{grants.map(g => <div key={JSON.stringify([g.repositoryId, g.login, g.inviteId])} className="repo-line">
    <strong>{view?.repositories.find(r => r.id === g.repositoryId)?.fullName}</strong>
    <RepositoryState t={t} state={g.state} />
    <small>@{g.login} · {t(g.access)}{(!g.state || ['pending', 'failed', 'manual'].includes(g.status)) && ' · ' + t(g.status)}</small>
  </div>)}</>;
}

/** What the rule foresees for this person and what is still missing. It leads to the form and sends nothing. */
function MissingAccess({ memberId, session }: { memberId: string; session: RepositorySession }) {
  const { t, view } = session;
  return <>{view?.repositories.filter(repo => plannedFor(planOf(view, repo.id), memberId) &&
    withoutGrant(view, repo).some(person => person.id === memberId)).map(repo => <div key={repo.id} className="repo-line">
      <strong>{repo.fullName}</strong><RepositoryState t={t} state="missing" /></div>)}</>;
}

function unchanged(view: RepoView | undefined, plan: Reviewed) {
  return view?.owner && plan.choices.length && plan.choices.every(choice =>
    view.repositories.some(r => r.id === choice.repositoryId && r.revision === choice.revision) &&
    (choice.plan === undefined || (planOf(view, choice.repositoryId)?.revision ?? 0) === choice.plan));
}

export function useRepositoryAccess(scope: RepoScope | undefined, teamBusy: boolean) {
  const session = useRepositories(scope);
  const g = githubText(useUiLanguage());
  const { t, key, pending, view, run, message } = session;
  const [draft, setDraft] = useState<Member>();
  const [review, setReview] = useState<Reviewed>();
  const [confirmed, setConfirmed] = useState(false);
  const [apart, setApart] = useState<string[]>([]);
  const [removal, setRemoval] = useState<RepoTarget>();
  function reset(next?: Member) {
    setDraft(next); setReview(undefined); setConfirmed(false); setApart([]);
  }
  useLayoutEffect(() => { reset(); setRemoval(undefined); }, [key]);
  const active = !!key && !!view?.owner && !!view.repositories.length;
  const busy = !!pending && pending !== 'list';
  async function send(member: Member) {
    if (!active || !draft || !review || !confirmed || !unchanged(view, review) || teamBusy || busy) return;
    if (!sameTarget(member, draft)) return;
    const separate = apartFor(view, review, member.memberId).map(repo => repo.id);
    if (separate.some(id => !apart.includes(id))) return;
    setConfirmed(false); setApart([]);
    const result = await run({ action: 'invite', target: { memberId: member.memberId }, confirmed: true,
      user: review.user, choices: review.choices, ...(separate.length && { apart: separate }) });
    if (result) reset();
  }

  function history(target: RepoTarget) {
    const grants = grantsFor(view, target);
    return active && grants.length ? <div className="repo-access"><GrantList grants={grants} session={session} /></div> : null;
  }

  function editor({ id: memberId, displayName, planningOnly, github, needsGithub }: Person) {
    if (!active) return null;
    const target = { memberId, displayName };
    const editing = !!draft && sameTarget(draft, target);
    const grants = grantsFor(view, target);
    if (planningOnly) return history(target);
    if (needsGithub && !github) return <div className="repo-access">
      <GrantList grants={grants} session={session} />
      <small>{g('missing').replaceAll('{name}', displayName)}</small>
    </div>;
    return <div className="repo-access">
      <GrantList grants={grants} session={session} />
      <MissingAccess memberId={memberId} session={session} />
      {editing ? <>
        <AccessSelection key={JSON.stringify(target)} session={session} teamBusy={teamBusy} confirmed={confirmed} review={review}
          apart={apart} onApart={setApart} onConfirm={setConfirmed}
          onReview={plan => { setReview(plan); setConfirmed(false); setApart([]); }}
          member={target} github={github} cancel={() => reset()} send={() => void send(target)} />
        {review && !unchanged(view, review) && <small className="repo-alert" role="alert">{t('reviewError')}</small>}
      </> : <button type="button" className="text-button" disabled={busy || teamBusy}
        onClick={() => reset(target)}><GitBranch aria-hidden size={15} />{t('access')}</button>}
    </div>;
  }

  function revokePrompt(target: RepoTarget) {
    if (!active) return null;
    const grants = grantsFor(view, target);
    if (!grants.length) return null;
    const eligible = grants.filter(g => g.status === 'invited');
    return <div className="repo-access">
      {eligible.length > 0 && <>
        <label className="repo-check"><input type="checkbox" disabled={busy || teamBusy}
          checked={!!removal && sameTarget(removal, target)}
          onChange={event => setRemoval(event.currentTarget.checked ? target : undefined)} />{t('revokeAlso')}</label>
        <GrantList grants={eligible} session={session} />
        <small>{t('revokeHint')}</small>
      </>}
      {eligible.length < grants.length && <small>{t('external')}</small>}
    </div>;
  }

  /** Tells whether nothing is left to do. A failure stays readable in the feedback. */
  async function afterRemoval(target: RepoTarget) {
    if (!removal || !sameTarget(removal, target)) return true;
    setRemoval(undefined);
    const repositoryIds = grantsFor(view, target).filter(g => g.status === 'invited').map(g => g.repositoryId);
    if (!repositoryIds.length) return true;
    const result = await run({ action: 'revoke', target, repositoryIds });
    return !!result && !result.problems?.length;
  }

  const feedback = key && (message || busy) && session.failure !== 'user' ? <div className="repo-access">
    {busy ? <small role="status">{t('working')}</small> : <>
      <small role="alert" className="repo-alert">{message} {session.failure === 'invite' && t('external')}</small>
      {session.failure === 'list' && <button type="button" className="text-button" disabled={teamBusy}
        onClick={() => void run({ action: 'list' })}>{t('retry')}</button>}
    </>}
  </div> : null;

  return { busy, loading: pending === 'list', editor, history, feedback, revokePrompt, afterRemoval,
    clearRemoval: () => setRemoval(undefined), afterJoin: active ? t('afterJoin') : undefined };
}
