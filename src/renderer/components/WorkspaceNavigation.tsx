import { useLayoutEffect, useRef } from 'react';
import { AgentIdentity } from './AgentIdentity';
import { ArrowUpRight } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { TeamPresenceMember, TeamPresenceView } from '../../shared/team-presence';
import type { LanguagePreference } from '../language';
import { navigationGroups, sharedViewName, viewName, type View, type views } from '../project-views';
export { sharedViewName, viewName, views, type View } from '../project-views';

interface Props {
  activeView: View;
  language?: LanguagePreference;
  decisionCount: number | null;
  decisionHasMore?: boolean;
  onView: (view: View) => void;
  onOpenCard?: (cardId: string) => void;
  status?: ProjectNavigationStatus | null;
  teammates?: TeamPresenceMember[];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/u).filter(Boolean);
  return (parts.length > 1 ? `${parts[0]![0]}${parts.at(-1)![0]}` : (parts[0] ?? '?').slice(0, 2)).toLocaleUpperCase();
}

export function NavigationPresenceBadge({ teammates, view }: { teammates: TeamPresenceMember[]; view: TeamPresenceView }) {
  const viewers = teammates.filter((member) => member.view === view);
  if (!viewers.length) return null;
  return <span className="nav-presence" aria-hidden="true">
    {viewers.slice(0, 1).map((member) => <span className="nav-presence-face" key={member.memberId}>{initials(member.displayName)}</span>)}
    {viewers.length > 1 ? <span className="nav-presence-more">+{viewers.length - 1}</span> : null}
  </span>;
}

export function navigationPresenceLabel(teammates: TeamPresenceMember[], view: TeamPresenceView, language: LanguagePreference): string {
  const names = teammates.filter((member) => member.view === view).map((member) => member.displayName);
  return names.length ? `${language === 'en' ? 'Viewing: ' : 'Aktuell hier: '}${names.join(', ')}` : '';
}

export interface ProjectNavigationStatus { activeCards: number; runningSessions: number; firstRunning?: { cardId: string; cardTitle: string; agentId?: string; agentName: string } }

export function projectNavigationStatus(snapshot: ProjectSnapshot | null, projectId: string | null): ProjectNavigationStatus | null {
  if (!snapshot || !projectId || snapshot.project.id !== projectId) return null;
  const running = snapshot.sessions.filter((session) => session.state === 'running');
  const first = running.find((session) => Boolean(session.cardId) && snapshot.cards.some((card) => Boolean(card.id) && card.id === session.cardId));
  const card = snapshot.cards.find((item) => item.id === first?.cardId);
  return {
    activeCards: snapshot.cards.filter((card) => !card.archivedAt).length,
    runningSessions: running.length,
    ...(first && card ? { firstRunning: { cardId: card.id, cardTitle: card.title, agentId: first.agentId, agentName: snapshot.agents?.find((agent) => agent.id === first.agentId)?.name ?? 'Agent' } } : {}),
  };
}

type NavigationProps = Pick<Props, 'activeView' | 'language' | 'teammates' | 'onView'>;

function useNavigationRail(activeView: View) {
  const rail = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const reveal = () => {
      const nav = rail.current;
      if (!nav || (nav.scrollWidth <= nav.clientWidth && nav.scrollHeight <= nav.clientHeight)) return;
      nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    reveal();
    window.addEventListener('resize', reveal);
    return () => window.removeEventListener('resize', reveal);
  }, [activeView]);
  return rail;
}

function navigationItem({ activeView, language = 'de', decisionCount, decisionHasMore = false, onView, status, teammates = [] }:
  NavigationProps & Partial<Pick<Props, 'decisionCount' | 'decisionHasMore' | 'status'>>, nameFor = viewName) {
  return ({ id, icon: Icon }: typeof views[number]) => {
    const name = nameFor(id, language);
    const runningOnBoard = id === 'board' && Boolean(status?.runningSessions);
    const viewers = navigationPresenceLabel(teammates, id, language);
    const baseLabel = id === 'decisions' && decisionCount === null ? `${name}: ${language === 'en' ? 'checking open items' : 'offene Einträge werden geprüft'}`
      : id === 'decisions' && decisionCount ? `${name}: ${decisionHasMore ? language === 'en' ? 'at least ' : 'mindestens ' : ''}${decisionCount} ${language === 'en' ? 'open' : 'offen'}`
      : runningOnBoard ? `${name}: ${status!.runningSessions} ${language === 'en' ? 'active agent runs' : 'aktive Agentenläufe'}` : name;
    return (
    <button key={id} type="button" className={activeView === id ? 'nav-item active' : 'nav-item'}
      onClick={() => onView(id)} aria-current={activeView === id ? 'page' : undefined}
      aria-label={viewers ? `${baseLabel} · ${viewers}` : baseLabel} title={viewers ? `${name} · ${viewers}` : name}>
      <Icon size={18} aria-hidden="true" /><span className="nav-label">{name}</span>
      {runningOnBoard ? <span className="nav-running-indicator" aria-hidden="true" /> : null}
      <NavigationPresenceBadge teammates={teammates} view={id} />
      {id === 'decisions' && decisionCount === null ? <span className="nav-count" aria-hidden="true">…</span> : null}
      {id === 'decisions' && Boolean(decisionCount) ? <span className="nav-count" aria-hidden="true">{decisionCount}{decisionHasMore ? '+' : ''}</span> : null}
    </button>);
  };
}

function ProjectNavigation(props: NavigationProps & Partial<Props> & { shared?: boolean }) {
  const language = props.language ?? 'de';
  const en = language === 'en';
  const item = navigationItem(props, props.shared ? sharedViewName : viewName);
  const rail = useNavigationRail(props.activeView);
  const label = props.shared ? en ? 'Shared project' : 'Gemeinsames Projekt' : en ? 'Main navigation' : 'Hauptnavigation';
  return <nav ref={rail} className="side-nav" aria-label={label}>
    <div className="nav-primary" role="group" aria-label={en ? 'Planning' : 'Planung'}>
      <span className="nav-other-title" aria-hidden="true">{en ? 'Planning' : 'Planung'}</span>
      {navigationGroups.find(group => group.id === 'planning')!.items.map(item)}
    </div>
    <div className="nav-other" role="group" aria-label={en ? 'More views' : 'Weitere Ansichten'}>
      {navigationGroups.filter(group => group.id !== 'planning').map(group =>
        <div key={group.id} className="nav-other-group" role="group" aria-label={group[language]}>
          <span className="nav-other-title" aria-hidden="true">{group[language]}</span>
          <div className="nav-other-items">{group.items.map(item)}</div>
        </div>)}
    </div>
  </nav>;
}

export function SharedProjectNavigation(props: NavigationProps) {
  return <ProjectNavigation {...props} shared />;
}

export function WorkspaceNavigation(props: Props) {
  const { language = 'de', onView, onOpenCard, status } = props;
  return <><ProjectNavigation {...props} />{status ? <div className="sidebar-status" aria-label={language === 'en' ? 'Project status' : 'Projektstatus'}>
    <div className="sidebar-status-summary">
      <button type="button" className="sidebar-sessions-link" onClick={() => onView('activity')}
        aria-label={language === 'en' ? `Open agent sessions: ${status.runningSessions} active` : `Agentensitzungen öffnen: ${status.runningSessions} aktiv`}
        title={language === 'en' ? 'Open agent sessions' : 'Agentensitzungen öffnen'}>
        {status.runningSessions > 0 ? <span className="sidebar-status-live" aria-hidden="true" /> : null}
        <strong>{status.runningSessions}</strong> {language === 'en' ? `active ${status.runningSessions === 1 ? 'run' : 'runs'}` : `${status.runningSessions === 1 ? 'Lauf' : 'Läufe'} aktiv`}
        <ArrowUpRight size={12} aria-hidden="true" />
      </button>
      <span className="sidebar-status-separator" aria-hidden="true">·</span>
      <span><strong>{status.activeCards}</strong> {language === 'en' ? `${status.activeCards === 1 ? 'card' : 'cards'}` : `${status.activeCards === 1 ? 'Karte' : 'Karten'}`}</span>
    </div>
    {status.firstRunning && onOpenCard ? <button type="button" className="sidebar-running-card" onClick={() => onOpenCard(status.firstRunning!.cardId)} title={`${status.firstRunning.agentName}: ${status.firstRunning.cardTitle}`}><span className="sidebar-running-agent"><AgentIdentity agentId={status.firstRunning.agentId} name={status.firstRunning.agentName} /></span><span aria-hidden="true">→</span><span className="sidebar-running-title">{status.firstRunning.cardTitle}</span></button> : null}
  </div> : null}</>;
}
