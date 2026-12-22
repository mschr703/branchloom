import { useLayoutEffect, useState } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { GitIdentity, ProjectRepository, RepoAccess, RepoChoice, RepoGrant, RepoScope, RepoTarget, RepoView } from '../../shared/project-repositories';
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

function AccessSelection({ session, teamBusy, review, confirmed, onConfirm, onReview, cancel, send, member, github }: {
  session: RepositorySession; teamBusy: boolean; review?: Reviewed; confirmed: boolean; member: Member; github?: MemberGithub;
  onConfirm: (checked: boolean) => void; onReview: (plan?: Reviewed) => void; cancel: () => void; send: () => void;
}) {
  const { t, view, run, pending } = session;
  const language = useUiLanguage();
  const [login, setLogin] = useState(github?.login ?? '');
  const [unverified, setUnverified] = useState('');
  const [access, setAccess] = useState<Record<string, RepoAccess | ''>>({});
  const busy = teamBusy || !!pending;
  const userName = login.trim().replace(/^@/, '');
  const repos = view?.repositories ?? [];
  const choices = repos.flatMap(repo => {
    const permission = access[repo.id];
    return permission ? [{ repositoryId: repo.id, revision: repo.revision, access: permission }] : [];
  });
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
      const personal = repo.ownerType === 'User';
      return <div key={repo.id} className="repo-choice">
        <div className="repo-stack"><strong>{repo.fullName}</strong><small>{t(repo.visibility)}</small></div>
        {confirmedChoice ? <strong>{t(confirmedChoice.access)}</strong>
          : <select value={access[repo.id] ?? ''} disabled={busy} aria-label={t('access') + ' · ' + repo.fullName}
            onChange={event => setAccess({ ...access, [repo.id]: event.currentTarget.value as RepoAccess | '' })}>
            <option value="">{t('none')}</option>
            {(!personal || repo.visibility === 'public') && <option value="read">{t('read')}</option>}
            <option value="write">{t('write')}</option>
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
      <button type="button" className="secondary-button" disabled={!confirmed || busy || !unchanged(view, review)} onClick={send}>{t('send')}</button>
    </> : <button type="button" className="secondary-button" disabled={busy || !choices.length || !validGithubLogin(userName)}
      onClick={() => void check()}>{t('review')}</button>}
  </div>;
}

function GrantList({ grants, session }: { grants: RepoGrant[]; session: RepositorySession }) {
  const { t, view } = session;
  return <>{grants.map(g => <div key={JSON.stringify([g.repositoryId, g.login, g.inviteId])} className="repo-line">
    <strong>{view?.repositories.find(r => r.id === g.repositoryId)?.fullName}</strong>
    <small>@{g.login} · {t(g.access)} · {t(g.status)}</small>
  </div>)}</>;
}

function unchanged(view: RepoView | undefined, plan: Reviewed) {
  return view?.owner && plan.choices.length && plan.choices.every(choice =>
    view.repositories.some(r => r.id === choice.repositoryId && r.revision === choice.revision));
}

export function useRepositoryAccess(scope: RepoScope | undefined, teamBusy: boolean) {
  const session = useRepositories(scope);
  const g = githubText(useUiLanguage());
  const { t, key, pending, view, run, message } = session;
  const [draft, setDraft] = useState<Member>();
  const [review, setReview] = useState<Reviewed>();
  const [confirmed, setConfirmed] = useState(false);
  const [removal, setRemoval] = useState<RepoTarget>();
  function reset(next?: Member) {
    setDraft(next); setReview(undefined); setConfirmed(false);
  }
  useLayoutEffect(() => { reset(); setRemoval(undefined); }, [key]);
  const active = !!key && !!view?.owner && !!view.repositories.length;
  const busy = !!pending && pending !== 'list';
  async function send(member: Member) {
    if (!active || !draft || !review || !confirmed || !unchanged(view, review) || teamBusy || busy) return;
    if (!sameTarget(member, draft)) return;
    setConfirmed(false);
    const result = await run({ action: 'invite', target: { memberId: member.memberId }, confirmed: true,
      user: review.user, choices: review.choices });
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
      {editing ? <>
        <AccessSelection key={JSON.stringify(target)} session={session} teamBusy={teamBusy} confirmed={confirmed} review={review}
          onConfirm={setConfirmed} onReview={plan => { setReview(plan); setConfirmed(false); }}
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

  async function afterRemoval(target: RepoTarget) {
    if (!removal || !sameTarget(removal, target)) return;
    setRemoval(undefined);
    const repositoryIds = grantsFor(view, target).filter(g => g.status === 'invited').map(g => g.repositoryId);
    if (repositoryIds.length) await run({ action: 'revoke', target, repositoryIds });
  }

  const feedback = key && (message || busy) && session.failure !== 'user' ? <div className="repo-access">
    {busy ? <small role="status">{t('working')}</small> : <>
      <small role="alert" className="repo-alert">{message} {session.failure === 'invite' && t('external')}</small>
      {session.failure === 'list' && <button type="button" className="text-button" disabled={teamBusy}
        onClick={() => void run({ action: 'list' })}>{t('retry')}</button>}
    </>}
  </div> : null;

  return { busy, editor, history, feedback, revokePrompt, afterRemoval,
    clearRemoval: () => setRemoval(undefined), afterJoin: active ? t('afterJoin') : undefined };
}
