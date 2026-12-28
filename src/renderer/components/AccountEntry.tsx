import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, CircleUserRound, FolderOpen, KeyRound, Laptop, LogIn, UsersRound } from 'lucide-react';
import type { SharedProjectTarget } from '../use-team-projects';
import { sharedProjectChoices } from '../project-choice';
import type { EndedAccount, PersonalAccount } from '../../shared/personal-account';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { SharedBoardIllustration } from './SharedBoardIllustration';
import { SignedOutReason } from './SignedOutNotice';
import { signedOutText } from './signed-out-language';
import { Portrait, memberMonogram } from './TeamProfile';
import type { CloudPlan } from '../use-cloud-plan';
import { CloudPlanBadge, useCloudPlanText } from './CloudPlanBadge';

export type AccountPage = 'login' | 'register' | 'teams' | 'devices' | 'share' | 'join' | 'localTeam' | 'github';
export type AccountTarget = { page: AccountPage; code?: string; projectId?: string;
  resumeHosting?: boolean; preferredTeamId?: string };
export const AccountActions = createContext<{
  open: (target: AccountTarget) => void; personal: PersonalAccount | null; plan?: CloudPlan | null;
} | null>(null);

export function useAccountEntry() {
  const [target, setTarget] = useState<AccountTarget | null>(null);
  const [personal, setPersonal] = useState<PersonalAccount | null>(null);
  const [ended, setEnded] = useState<EndedAccount | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const generation = useRef(0);
  const replace = useCallback((account: PersonalAccount | null) => {
    generation.current++;
    setPersonal(account); setEnded(null); setRefreshFailed(false);
  }, []);
  const reload = useCallback(async () => {
    const key = ++generation.current;
    try {
      const value = await window.studio.personalAccount?.({ action: 'current' }) ?? null;
      const gone = value ? null : await window.studio.endedPersonalAccount?.().catch(() => null) ?? null;
      if (key === generation.current) { setPersonal(value); setEnded(gone); setRefreshFailed(false); }
      return value;
    } catch (reason) {
      // Keep the profile during an outage without advertising its last known plan.
      if (key === generation.current) setRefreshFailed(true);
      throw reason;
    }
  }, []);
  const hideEnded = useCallback(() => {
    setEnded(null);
    void window.studio.dismissEndedPersonalAccount?.().catch(() => undefined);
  }, []);
  useEffect(() => {
    void reload().catch(() => undefined);
    return () => { generation.current++; };
  }, [reload]);
  return { target, open: setTarget, personal, confirmedPersonal: refreshFailed ? null : personal, ended, hideEnded, replace, reload };
}

export function ProfileTrigger({ disabled, fallback }: { disabled: boolean;
  fallback?: { displayName: string; picture: string | null } | null }) {
  const t = accountText(useUiLanguage());
  const hub = useContext(AccountActions)!;
  const person = hub.personal?.account ?? fallback;
  const plan = person && hub.plan;
  const access = useCloudPlanText(plan);
  return <button type="button" className={'icon-button account-trigger' + (person ? ' topbar-profile' : '') + (plan ? ' has-cloud-plan' : '')}
    disabled={disabled} aria-haspopup="dialog" aria-label={[t('profileTeams'), person?.displayName, access].filter(Boolean).join(' · ')}
    title={[t('profileTeams'), access].filter(Boolean).join(' · ')} onClick={() => hub.open({ page: 'teams' })}>
    {person ? <><span aria-hidden="true">{person.picture ? <Portrait value={person.picture} /> : memberMonogram(person.displayName)}</span>
      {plan && <CloudPlanBadge plan={plan} />}</>
      : <CircleUserRound size={22} strokeWidth={1.6} aria-hidden="true" />}
  </button>;
}

export function Welcome({ local, join, onImport, signedOut = false }: {
  local: (idea?: string) => void; join: () => void; onImport: () => void; signedOut?: boolean;
}) {
  const language = useUiLanguage();
  const [idea, setIdea] = useState(''), heading = useId();
  const t = accountText(language);
  const hub = useContext(AccountActions)!;
  const ui = (key: Parameters<typeof languageText>[1]) => languageText(language, key);
  return <div className="empty-intro first-run">
    <div className="welcome-layout">
      <section className="welcome-art">
        <SharedBoardIllustration />
        <p>{signedOut ? ui('firstRunText') : t('ideaFirst')}</p>
        <details><summary>{t('more')}</summary><p className="first-run-detail">{ui('firstRunDetail')}</p></details>
      </section>
      <section className="welcome-paths">
        <h2 id={heading}>{signedOut ? signedOutText(language)('title') : t('build')}</h2>
        {signedOut && <div className="welcome-signed-out" role="status"><SignedOutReason /></div>}
        <div className="first-run-actions">
          {!signedOut && <form className="welcome-idea" onSubmit={event => {
            event.preventDefault();
            if (idea.trim()) local(idea.trim());
          }}>
            <textarea rows={3} maxLength={500} aria-labelledby={heading} aria-describedby={heading + '-access'}
              placeholder={t('example')} value={idea} onChange={event => setIdea(event.target.value)} />
            <div>
              <button type="submit" className="primary-button" disabled={!idea.trim()}>{t('local')}<ArrowRight aria-hidden="true" /></button>
              <button type="button" className="welcome-existing" onClick={() => local()}><FolderOpen aria-hidden="true" />{t('existing')}</button>
            </div>
            <small id={heading + '-access'}>{t('localAccess')}</small>
          </form>}
          <div className={signedOut ? 'welcome-way' : 'welcome-way welcome-account'}>
            <button type="button" className={'welcome-main' + (signedOut ? ' is-next' : '')} onClick={() => hub.open({ page: hub.personal ? 'teams' : 'login' })}>
              {hub.personal ? <UsersRound /> : <LogIn />}{hub.personal ? t('teams') : t('login')}<ArrowRight />
            </button>
            {hub.personal ? <small>{hub.personal.account.displayName}</small> :
              <button type="button" className="text-button" onClick={() => hub.open({ page: 'register' })}>{t('register')}</button>}
          </div>
          {signedOut && <div className="welcome-way">
            <button type="button" className="welcome-main primary-button" onClick={() => local()}>
              <FolderOpen />{t('local')}<ArrowRight />
            </button>
            <small>{t('free')}</small>
          </div>}
          <button type="button" className="welcome-row secondary-button" onClick={join}>
            <KeyRound /><span><strong>{t('join')}</strong><small>{ui('redeemInvitation')}</small></span><ArrowRight />
          </button>
          <button type="button" className="welcome-row" onClick={() => hub.open({ page: 'devices' })}>
            <Laptop /><span><strong>{t('devices')}</strong><small>{t('otherDevice')}</small></span><ArrowRight />
          </button>
        </div>
        <div className="welcome-links">
          <button className="first-run-import" type="button" onClick={onImport}>{ui('firstRunImport')}</button>
        </div>
      </section>
    </div>
  </div>;
}

/** Multiple accessible projects need a deliberate selection, including after a desktop restart. */
export function SharedLanding({ title, projects, choose, local }: {
  title: string; projects: SharedProjectTarget[]; choose: (project: SharedProjectTarget) => void; local: () => void;
}) {
  const language = useUiLanguage();
  const t = accountText(language);
  const hub = useContext(AccountActions)!;
  const { groups, teams, names } = sharedProjectChoices(projects, languageText(language, 'openTeam'));
  return <section className="empty-intro shared-landing">
    <h2>{title}</h2>
    {[...groups].map(([key, items]) => <section key={key}>
      <h3>{teams.get(key)}</h3>
      {items.map(item => <button key={item.projectId} type="button" className="shared-choice"
        onClick={() => choose(item)}><FolderOpen size={17} /><bdi>{names.get(item)}</bdi>
        {item.archived && <small>{t('archived')}</small>}<ArrowRight size={16} aria-hidden="true" /></button>)}
    </section>)}
    <div><button type="button" className="text-button" onClick={() => hub.open({ page: 'teams' })}>{t('profileTeams')}</button>
      <button type="button" className="text-button" onClick={local}>{t('local')}</button></div>
  </section>;
}
