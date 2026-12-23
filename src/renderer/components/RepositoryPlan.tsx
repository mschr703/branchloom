import { useId, useState, type ReactNode } from 'react';
import { CircleCheck, CircleDashed, Download, Mail } from 'lucide-react';
import { plannedAccess, plannedFor, possibleAccess, type ProjectRepository, type RepoAccess, type RepoNeed, type RepoPerson,
  type RepoPlan, type RepoStanding, type RepoView } from '../../shared/project-repositories';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { filled } from './repository-language';
import type { RepositorySession } from './useRepositories';

type Text = RepositorySession['t'];
export const needText = { required: 'required', optional: 'optional', private: 'chosen' } as const;
const needHint = { required: 'requiredHint', optional: 'optionalHint', private: 'chosenHint' } as const;
const states = { connected: ['connected', CircleCheck], invited: ['openInvite', Mail], missing: ['noAccess', CircleDashed],
  setup: ['localSetup', Download] } as const;
const permissions = { none: 'permissionNone', read: 'read', write: 'write', admin: 'permissionAdmin' } as const;

export const planOf = (view: RepoView | undefined, repositoryId: string) => view?.plans?.find(plan => plan.repositoryId === repositoryId);
/** An open grant stays the only one. Offering it again would end in a second invitation or a silent upgrade. */
const granted = (view: RepoView, repositoryId: string, memberId: string) => view.grants.some(grant =>
  grant.repositoryId === repositoryId && grant.memberId === memberId && !['removed', 'failed'].includes(grant.status));

/** The people a rule foresees who have not been given anything yet. */
export const withoutGrant = (view: RepoView, repo: ProjectRepository): RepoPerson[] => {
  const plan = planOf(view, repo.id);
  return (view.people ?? []).filter(person => plannedFor(plan, person.id) &&
    !view.grants.some(grant => grant.repositoryId === repo.id && grant.memberId === person.id && grant.status !== 'removed'));
};
export const offeredTo = (view: RepoView, memberId: string) => view.repositories.filter(repo => !granted(view, repo.id, memberId));
/** Service, rule, role and GitHub each set a limit. Only what all four allow can be chosen. */
export function choosable(view: RepoView, repo: ProjectRepository, memberId: string): RepoAccess[] {
  const plan = planOf(view, repo.id), person = view.people?.find(item => item.id === memberId);
  return possibleAccess(repo).filter(access => access === 'read' || (plan?.access !== 'read' && person?.write !== false));
}

export function RepositoryState({ t, state }: { t: Text; state?: RepoStanding['state'] }) {
  if (!state) return null;
  const [key, Icon] = states[state];
  return <span className="repo-state" data-state={state}><Icon aria-hidden size={14} />{t(key)}</span>;
}

/** Only an answer from GitHub counts as the actual right. What was granted stands next to it. */
export function ActualAccess({ t, permission, checkedAt, own }: RepoStanding & { t: Text; own?: boolean }) {
  const language = useUiLanguage();
  if (!permission || !checkedAt) return null;
  const time = new Date(checkedAt).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
  return <small>{filled(t(own ? 'yours' : 'atGithub'), { access: t(permissions[permission]) })} · {filled(t('checkedAt'), { time })}</small>;
}

export function RepositoryPlan({ session, repo, children }: { session: RepositorySession; repo: ProjectRepository; children?: ReactNode }) {
  const { t, view, run, pending } = session;
  const [editing, setEditing] = useState(false);
  if (!view) return null;
  const plan = planOf(view, repo.id), open = withoutGrant(view, repo), own = view.own?.[repo.id];
  return <section className="repo-plan" aria-label={t('access') + ' · ' + repo.fullName}>
    {editing ? <PlanForm key={plan?.revision ?? 0} session={session} repo={repo} plan={plan} close={() => setEditing(false)} /> : <>
      {(plan || (view.owner && view.plans)) && <div className="repo-stack">
        <strong>{t(plan ? needText[plan.need] : 'unset')}</strong>
        {plan && view.owner && <small>{t(needHint[plan.need])} {filled(t('mostIs'), { access: t(plan.access) })}</small>}
      </div>}
      {own && <ActualAccess t={t} {...own} own />}
      {children}
      {open.map(person => <div key={person.id} className="repo-person">
        <div className="repo-line"><strong>{person.displayName}</strong><RepositoryState t={t} state="missing" /></div>
        {!plannedAccess(repo, plan, person) && <small>{filled(t('onlyReads'), { name: person.displayName })}</small>}
      </div>)}
      {open.length > 0 && <small>{t('grantHint')}</small>}
      <div className="repo-line">
        {view.owner && view.plans && <button type="button" className="text-button" disabled={!!pending}
          onClick={() => setEditing(true)}>{t('setPlan')}</button>}
        <button type="button" className="text-button" disabled={!!pending}
          onClick={() => void run({ action: 'check', repositoryId: repo.id })}>{t('checkAccess')}</button>
      </div>
    </>}
  </section>;
}

function PlanForm({ session, repo, plan, close }: { session: RepositorySession; repo: ProjectRepository; plan?: RepoPlan; close: () => void }) {
  const { t, view, run, pending } = session;
  const possible = possibleAccess(repo), people = view?.people ?? [], id = useId();
  const [need, setNeed] = useState<RepoNeed | undefined>(plan?.need);
  const [access, setAccess] = useState<RepoAccess>(plan?.access ?? possible[0]!);
  const [chosen, setChosen] = useState<string[]>(plan?.people ?? []);
  const fits = (person: RepoPerson) => possible.includes(access === 'write' && person.write ? 'write' : 'read');
  const selected = need === 'private' ? people.filter(person => chosen.includes(person.id) && fits(person)).map(person => person.id) : [];

  async function save() {
    if (!need) return;
    const expectedRevision = plan?.revision ?? 0;
    if (await run({ action: 'plan', repositoryId: repo.id, need, access, people: selected, expectedRevision })) close();
  }

  return <form className="repo-form" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={!!pending}><legend>{t('who')}</legend>
      {(['required', 'optional', 'private'] as const).map(value => <label key={value} className="repo-option">
        <input type="radio" name={id} value={value} checked={need === value} onChange={() => setNeed(value)}
          aria-describedby={`${id}-${value}`} /><span>{t(needText[value])}</span>
        <small id={`${id}-${value}`}>{t(needHint[value])}</small></label>)}
    </fieldset>
    {need === 'private' && <fieldset disabled={!!pending}><legend>{t('selectedPeople')}</legend>
      {people.length ? people.map(person => <label key={person.id} className="repo-option">
        <input type="checkbox" checked={selected.includes(person.id)} disabled={!fits(person)} onChange={() => setChosen(rows =>
          rows.includes(person.id) ? rows.filter(item => item !== person.id) : [...rows, person.id])} /><span>{person.displayName}</span>
        {!fits(person) && <small>{filled(t('onlyReads'), { name: person.displayName })}</small>}</label>) : <small>{t('nobody')}</small>}
    </fieldset>}
    <label>{t('most')}<select value={access} disabled={!!pending || possible.length < 2}
      onChange={event => setAccess(event.currentTarget.value as RepoAccess)}>
      {possible.map(value => <option key={value} value={value}>{t(value)}</option>)}</select>
      {!possible.includes('read') && <small>{t('personal')}</small>}</label>
    <small>{t('planHint')}</small>
    <div className="repo-line">
      <button type="submit" className="primary-button" disabled={!!pending || !need}>{t('save')}</button>
      <button type="button" className="text-button" disabled={!!pending} onClick={close}>{t('cancel')}</button>
    </div>
  </form>;
}
