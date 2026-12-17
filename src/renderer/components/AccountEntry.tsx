import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ArrowRight, CircleUserRound, FolderOpen, KeyRound, Laptop, LogIn, UsersRound } from 'lucide-react';
import type { SharedProjectTarget } from '../use-team-projects';
import type { PersonalAccount } from '../../shared/personal-account';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { SharedBoardIllustration } from './SharedBoardIllustration';
import { Portrait, memberMonogram } from './TeamProfile';

export type AccountPage = 'login' | 'register' | 'teams' | 'devices' | 'share' | 'join' | 'localTeam';
export type AccountTarget = { page: AccountPage; code?: string; projectId?: string;
  resumeHosting?: boolean; preferredTeamId?: string };
export const AccountActions = createContext<{
  open: (target: AccountTarget) => void; personal: PersonalAccount | null;
} | null>(null);

export function useAccountEntry() {
  const [target, setTarget] = useState<AccountTarget | null>(null);
  const [personal, setPersonal] = useState<PersonalAccount | null>(null);
  const generation = useRef(0);
  const replace = useCallback((account: PersonalAccount | null) => {
    generation.current++;
    setPersonal(account);
  }, []);
  const reload = useCallback(async () => {
    const key = ++generation.current;
    const value = await window.studio.personalAccount?.({ action: 'current' }) ?? null;
    if (key === generation.current) setPersonal(value);
    return value;
  }, []);
  useEffect(() => {
    void reload().catch(() => undefined);
    return () => { generation.current++; };
  }, [reload]);
  return { target, open: setTarget, personal, replace, reload };
}

export function ProfileTrigger({ disabled, fallback }: { disabled: boolean;
  fallback?: { displayName: string; picture: string | null } | null }) {
  const t = accountText(useUiLanguage());
  const hub = useContext(AccountActions)!;
  const person = hub.personal?.account ?? fallback;
  return <button type="button" className={'icon-button account-trigger' + (person ? ' topbar-profile' : '')}
    disabled={disabled} aria-haspopup="dialog" aria-label={t('profileTeams') + (person ? ' · ' + person.displayName : '')}
    title={t('profileTeams')} onClick={() => hub.open({ page: 'teams' })}>
    {person ? <span aria-hidden="true">{person.picture ? <Portrait value={person.picture} /> : memberMonogram(person.displayName)}</span>
      : <CircleUserRound size={22} strokeWidth={1.6} aria-hidden="true" />}
  </button>;
}

export function Welcome({ local, join, onImport }: { local: () => void; join: () => void; onImport: () => void }) {
  const language = useUiLanguage();
  const t = accountText(language);
  const hub = useContext(AccountActions)!;
  const ui = (key: Parameters<typeof languageText>[1]) => languageText(language, key);
  return <div className="empty-intro first-run">
    <div className="welcome-layout">
      <section className="welcome-art">
        <SharedBoardIllustration />
        <p>{ui('firstRunText')}</p>
        <details><summary>{t('more')}</summary><p className="first-run-detail">{ui('firstRunDetail')}</p></details>
      </section>
      <section className="welcome-paths">
        <h2>{ui('firstRunTitle')}</h2>
        <div className="first-run-actions">
          <div className="welcome-way">
            <button type="button" className="welcome-main" onClick={() => hub.open({ page: hub.personal ? 'teams' : 'login' })}>
              {hub.personal ? <UsersRound /> : <LogIn />}{hub.personal ? t('teams') : t('login')}<ArrowRight />
            </button>
            {hub.personal ? <small>{hub.personal.account.displayName}</small> :
              <button type="button" className="text-button" onClick={() => hub.open({ page: 'register' })}>{t('register')}</button>}
          </div>
          <div className="welcome-way">
            <button type="button" className="welcome-main primary-button" onClick={local}>
              <FolderOpen />{t('local')}<ArrowRight />
            </button>
            <small>{t('free')}</small>
          </div>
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
  const groups = new Map<string, SharedProjectTarget[]>();
  for (const project of projects) {
    const list = groups.get(project.workspaceId) ?? [];
    list.push(project);
    groups.set(project.workspaceId, list);
  }
  return <section className="empty-intro shared-landing">
    <h2>{title}</h2>
    {[...groups].map(([key, items]) => <section key={key}>
      <h3>{items[0]?.workspaceName || languageText(language, 'openTeam')}</h3>
      {items.map(item => <button key={item.projectId} type="button" className="shared-choice"
        onClick={() => choose(item)}><FolderOpen size={17} /><bdi>{item.projectName}</bdi>
        {item.archived && <small>{t('archived')}</small>}<ArrowRight size={16} aria-hidden="true" /></button>)}
    </section>)}
    <div><button type="button" className="text-button" onClick={() => hub.open({ page: 'teams' })}>{t('profileTeams')}</button>
      <button type="button" className="text-button" onClick={local}>{t('local')}</button></div>
  </section>;
}
