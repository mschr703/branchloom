import { useContext, useState } from 'react';
import { ArrowUpRight, ChevronRight, Cloud, Folder, GitBranch, KeyRound, Laptop, LogOut, Pencil, Plus, Settings2, ShieldCheck, UsersRound } from 'lucide-react';
import type { SavedTeamConnection } from '../../main/team-connection-store';
import { communityPageUrl } from '../../shared/community-page';
import type { Membership, PersonalAccount } from '../../shared/personal-account';
import type { StudioAPI } from '../../shared/types';
import type { SharedProjectTarget, TeamProjects } from '../use-team-projects';
import { choiceLabels } from '../project-choice';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamAccessText, teamRoleName } from './team-access-language';
import { teamAccountText } from './team-account-language';
import { accountText } from './account-language';
import { githubText } from './account-github-language';
import type { GithubAccount } from './AccountGithub';
import { LocalPlanBackups } from './LocalPlanBackups';
import { OpenPlanCopy } from './TeamPlanFile';
import { ProfileFace } from './AccountProfile';
import { ProfileButton } from './TeamProfile';
import { TeamAccountButton } from './TeamAccountDialog';
import { AccountActions } from './AccountEntry';
import { CloudPlanBadge, useCloudPlanText } from './CloudPlanBadge';

export type AccountTeam = Membership & { source: 'local' | 'personal' | 'cloud' | 'remote'; label?: string };

export function accountTeams(local: Awaited<ReturnType<StudioAPI['localTeamDirectory']>>,
  personal: PersonalAccount | null, connections: SavedTeamConnection[], shared: SharedProjectTarget[],
  origin: string | null | undefined, checked?: TeamProjects['checked']): AccountTeam[] {
  const owned = local.map((team): AccountTeam => ({ source: 'local', workspaceId: team.workspaceId, workspaceName: team.name,
    memberId: connections.find(row => row.workspaceId === team.workspaceId && row.role === 'owner' && !row.personal)?.memberId ?? '',
    displayName: '', role: 'owner', projects: team.projects }));
  const linked = (personal?.teams ?? []).map((team): AccountTeam => {
    const confirmed = checked?.get(team.workspaceId);
    if (confirmed === undefined || !connections.some(row => row.personal &&
      row.workspaceId === team.workspaceId && row.memberId === team.memberId)) return { ...team, source: 'personal' };
    // A stale device grant can be reconnected through the account. Its old allocation is no longer confirmed.
    if (confirmed?.memberId !== team.memberId) return { ...team, source: 'personal', access: undefined };
    const projects = shared.filter(p => p.workspaceId === team.workspaceId && p.expectedMemberId === team.memberId && !p.archived)
      .map(p => ({ id: p.projectId, name: p.projectName }));
    return { ...team, source: 'personal', projects,
      ...(confirmed.role && { role: confirmed.role, planningOnly: confirmed.planningOnly }) };
  });
  const ids = new Set(owned.map(team => team.workspaceId));
  const other = connections.flatMap((c): AccountTeam[] => {
    if (ids.has(c.workspaceId) || c.personal) return [];
    const matching = shared.filter(p => p.workspaceId === c.workspaceId && p.expectedMemberId === c.memberId && !p.archived);
    if (!matching.length) return [];
    const cloud = !!origin && c.coordinatorUrl === origin + '/cloud';
    const confirmed = checked?.get(c.workspaceId);
    return [{ source: cloud ? 'cloud' : 'remote', memberId: c.memberId, displayName: c.displayName,
      role: c.role, ...(confirmed?.memberId === c.memberId && confirmed.planningOnly && { planningOnly: true }), workspaceId: c.workspaceId, workspaceName: matching[0]!.workspaceName || matching[0]!.projectName,
      projects: matching.map(p => ({ id: p.projectId, name: p.projectName })) }];
  });
  const all = [...linked, ...other, ...owned];
  const key = (team: AccountTeam) => team.workspaceName.normalize('NFKC').toLowerCase().trim();
  const names = new Map<string, number>();
  for (const team of all) names.set(key(team), (names.get(key(team)) ?? 0) + 1);
  return all.map(team => names.get(key(team)) === 1 ? team : {
    ...team, label: [team.workspaceName, team.projects[0]?.name, '#' + team.workspaceId.slice(0, 8)].filter(Boolean).join(' · '),
  });
}

function CloudBeta({ redeem }: { redeem: () => void }) {
  const t = accountText(useUiLanguage());
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = communityPageUrl('discord');
  async function visit() {
    setOpening(true);
    setFailed(false);
    try { await window.studio.openCommunityPage('discord'); }
    catch { setFailed(true); }
    finally { setOpening(false); }
  }
  return <section className="account-cloud-beta">
    <h3>{t('cloudBeta')}</h3>
    <p>{t('cloudBenefit')}</p>
    <p>{t('cloudNews')}</p>
    <div className="account-actions">
      <button className="text-button" type="button" disabled={opening} title={url} onClick={() => void visit()}>
        {t('discord')}<ArrowUpRight size={15} aria-hidden="true" />
      </button>
      <button className="text-button" type="button" onClick={redeem}>{t('redeemBeta')}</button>
    </div>
    {failed && <p role="alert">{t('discordError')} <bdi>{url}</bdi></p>}
  </section>;
}

export function AccountDirectory({ personal, github, teams, go, open, publish, add, signedOut, showCloudBeta, canRedeem, accountOffline, localFailed }: {
  personal: PersonalAccount | null; github?: GithubAccount['status']; teams: AccountTeam[]; showCloudBeta?: boolean; canRedeem?: boolean; accountOffline?: boolean; localFailed?: boolean;
  go: (page: 'edit' | 'join' | 'login' | 'register' | 'devices' | 'logout' | 'security' | 'github' | 'redeemBeta') => void;
  open: (team: AccountTeam, id?: string) => void; publish: (team: AccountTeam) => void;
  add: (team: AccountTeam) => void; signedOut: () => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const g = githubText(language);
  const person = personal?.account;
  const confirmed = useContext(AccountActions)?.plan;
  const plan = accountOffline ? null : confirmed;
  const access = useCloudPlanText(plan);
  const inactive = accountOffline ? [] : personal?.inactiveOwnedTeams ?? [];
  const date = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
  const until = (key: 'accessUntil' | 'betaUntil' | 'viaTeam' | 'accessExpired' | 'accessPaused', end: string) =>
    <time dateTime={end}>{t(key).replace('{date}', date.format(new Date(end)))}</time>;
  return <div className="account-directory">
    {person ? <div className="account-line">
      <ProfileFace name={person.displayName} photo={person.picture} />
      <div className="account-primary"><span className="account-name"><strong>{person.displayName}</strong>
        {plan && <CloudPlanBadge plan={plan} />}</span><small>@{person.username}</small>
        {access && <small>{access}</small>}
        {github?.connection && <small>GitHub: <bdi>{github.connection.login}</bdi></small>}</div>
      <button className="text-button" type="button" onClick={() => go('edit')}><Pencil size={15} />{t('edit')}</button>
    </div> : <div className="account-line">
      <button type="button" className="primary-button" onClick={() => go('login')}>{t('login')}</button>
      <button type="button" className="text-button" onClick={() => go('register')}>{t('register')}</button>
    </div>}
    {!person && plan && <p className="account-name"><CloudPlanBadge plan={plan} />{access}</p>}
    {person && <div>
      <button type="button" className="account-project" onClick={() => go('security')}>
        <ShieldCheck size={16} aria-hidden />{teamAccountText[language].security}<ChevronRight size={16} aria-hidden />
      </button>
      {(github === null || github?.available || github?.connection) && <button type="button" className="account-project" onClick={() => go('github')}>
        <GitBranch size={16} aria-hidden />{g('title')}{github && <span className="account-github-state">{g(github.connection ? 'on' : 'off')}</span>}
        <ChevronRight size={16} aria-hidden />
      </button>}
    </div>}
    <div className="account-actions">
      <button type="button" className="secondary-button" onClick={() => go('join')}><KeyRound size={16} />{t('join')}</button>
      <button type="button" className="text-button" onClick={() => go('devices')}><Laptop size={16} />{t('devices')}</button>
    </div>
    {!teams.length && !inactive.length && !accountOffline && !localFailed && <p>{t('empty')}</p>}
    {[true, false].map(owner => {
      const group = teams.filter(team => (team.role === 'owner') === owner);
      if (!group.length) return null;
      return <section key={String(owner)}>
        <h3>{owner ? t('ownedTeams') : t('other')}</h3>
        {group.map(team => {
          const { workspaceId, projects, memberId } = team;
          const pastDeadline = team.source === 'personal' && team.access && !(Date.parse(team.access.endsAt) > Date.now());
          const access = team.source === 'personal' && !accountOffline && !pastDeadline ? team.access : null;
          const local = team.source === 'local';
          const Icon = local ? Laptop : team.source === 'remote' ? UsersRound : Cloud;
          const first = projects[0];
          const names = choiceLabels(projects);
          return <div key={team.source + workspaceId} className="account-team">
            <div className="account-line">
              <Icon size={20} aria-hidden="true" />
              <div className="account-primary">
                <strong>{team.label ?? team.workspaceName}{team.source === 'cloud' && ' · ' + team.displayName}</strong>
                <small>{local ? t('onDevice') : team.source === 'remote' ? a.team : 'Cloud'} · {team.role === 'owner' ? t('owner') : teamRoleName(language, team)}</small>
                {team.source === 'personal' && <small>
                  {access ? until(owner ? access.kind === 'beta' ? 'betaUntil' : 'accessUntil' : 'viaTeam', access.endsAt) : t('accessUnknown')}
                </small>}
                {owner && access?.seats && access.used && <small>
                  {t('seats')} {access.seats - access.used}/{access.seats}
                  {access.projectLimit && <> · {t('projectSlots')} {projects.length}/{access.projectLimit}</>}
                </small>}
              </div>
              {!pastDeadline && owner && !!first && <button className="text-button" type="button" onClick={() => open(team)}>
                <Settings2 size={15} />{t('manage')}</button>}
            </div>
            {!pastDeadline && projects.map(p => <button key={p.id} type="button" className="account-project" onClick={() => open(team, p.id)}>
              <Folder size={16} aria-hidden="true" /><bdi>{names.get(p.id)}</bdi><ChevronRight size={16} aria-hidden="true" />
            </button>)}
            {!pastDeadline && !first && <p>{t('noAccess')}</p>}
            {!pastDeadline && <div className="account-line account-team-tools">
              {owner && !localFailed && team.source !== 'remote' && <button type="button" className="text-button" onClick={() => add(team)}>
                <Plus size={15} />{t('add')}</button>}
              {team.source === 'personal' && <button className="text-button" type="button" onClick={() => publish(team)}>
                <ArrowUpRight size={15} />{t('publish')}</button>}
              {first && (team.source === 'remote' || team.source === 'cloud') && <ProfileButton compact
                scope={{ memberId, expectedMemberId: memberId, workspaceId, projectId: first.id }} />}
              {team.source === 'cloud' && <TeamAccountButton workspaceId={workspaceId} displayName={team.displayName}
                onSignedOut={signedOut} onReconnected={signedOut} />}
            </div>}
          </div>;
        })}
      </section>;
    })}
    {!!inactive.length && <section>
      <h3>{t('inactiveOwned')}</h3>
      {inactive.map(team => <div key={team.workspaceId} className="account-team account-line">
        <Cloud size={20} aria-hidden="true" />
        <div className="account-primary">
          <strong>{team.workspaceName}</strong>
          <small>{until(team.status === 'expired' ? 'accessExpired' : 'accessPaused', team.endsAt)}</small>
        </div>
      </div>)}
      <p>{t('inactiveHelp')}</p>
    </section>}
    {showCloudBeta && <CloudBeta redeem={() => go('redeemBeta')} />}
    {!showCloudBeta && canRedeem && <div className="account-line">
      <button className="text-button" type="button" onClick={() => go('redeemBeta')}>{t('redeemBeta')}</button>
    </div>}
    <LocalPlanBackups />
    <OpenPlanCopy />
    {person && <div className="account-line">
      <button type="button" className="text-button" onClick={() => go('logout')}><LogOut size={15} />{t('logout')}</button>
    </div>}
  </div>;
}
