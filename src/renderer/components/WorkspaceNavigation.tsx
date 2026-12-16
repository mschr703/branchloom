import { useLayoutEffect, useRef } from 'react';
import { AgentIdentity } from './AgentIdentity';
import { Activity, ArrowUpRight, Bot, BrainCircuit, CalendarDays, Columns3, GitBranch, GitCommitHorizontal, Globe2, History, Inbox, Lightbulb, MessageCircle, MousePointer2, Network, Settings2, TerminalSquare, UsersRound } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { TeamPresenceMember, TeamPresenceView } from '../../shared/team-presence';
import type { LanguagePreference } from '../language';

export type View = 'board' | 'ideas' | 'chat' | 'activity' | 'workflows' | 'calendar' | 'team' | 'decisions' | 'whiteboard' | 'memory' | 'milestones' | 'agents' | 'terminal' | 'browser' | 'design' | 'changelog' | 'settings';

export const views: { id: View; name: string; icon: typeof Columns3 }[] = [
  { id: 'board', name: 'Board', icon: Columns3 },
  { id: 'ideas', name: 'Ideenraum', icon: Lightbulb },
  { id: 'chat', name: 'Projektgespräch', icon: MessageCircle },
  { id: 'activity', name: 'Aktivität', icon: Activity },
  { id: 'changelog', name: 'Changelog', icon: GitCommitHorizontal },
  { id: 'workflows', name: 'Workflows', icon: GitBranch },
  { id: 'calendar', name: 'Kalender', icon: CalendarDays },
  { id: 'team', name: 'Team', icon: UsersRound },
  { id: 'decisions', name: 'Entscheidungen', icon: Inbox },
  { id: 'whiteboard', name: 'Whiteboard', icon: Network },
  { id: 'memory', name: 'Memory', icon: BrainCircuit },
  { id: 'milestones', name: 'Zeitmaschine', icon: History },
  { id: 'agents', name: 'Agenten', icon: Bot },
  { id: 'terminal', name: 'Projekt-Terminal', icon: TerminalSquare },
  { id: 'browser', name: 'Webvorschau', icon: Globe2 },
  { id: 'design', name: 'Design', icon: MousePointer2 },
  { id: 'settings', name: 'Einstellungen', icon: Settings2 },
];

const englishViewNames: Record<View, string> = {
  board: 'Board', ideas: 'Ideas', chat: 'Project chat', activity: 'Activity', workflows: 'Workflows', calendar: 'Calendar',
  team: 'Team', decisions: 'Decisions', whiteboard: 'Whiteboard', memory: 'Memory',
  milestones: 'Timeline', agents: 'Agents', terminal: 'Project terminal', browser: 'Web preview',
  design: 'Design', changelog: 'Changelog', settings: 'Settings',
};

export function viewName(view: View, language: LanguagePreference): string {
  return language === 'en' ? englishViewNames[view] : views.find((item) => item.id === view)?.name ?? view;
}

const primaryViewIds: View[] = ['board', 'ideas', 'whiteboard', 'workflows', 'calendar'];
const primaryViews = primaryViewIds.map((id) => views.find((item) => item.id === id)!);
const secondaryGroups: { name: string; nameEn: string; ids: View[] }[] = [
  { name: 'Zusammenarbeit', nameEn: 'Collaboration', ids: ['chat', 'team', 'decisions'] },
  { name: 'Wissen & Entwurf', nameEn: 'Knowledge & design', ids: ['memory', 'design', 'milestones'] },
  { name: 'Verlauf & Prüfung', nameEn: 'History & review', ids: ['activity', 'changelog'] },
  { name: 'Werkzeuge', nameEn: 'Tools', ids: ['agents', 'terminal', 'browser', 'settings'] },
];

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

export function sharedViewName(id: View, language: 'de' | 'en') {
  return id === 'activity' ? language === 'en' ? 'Activity' : 'Verlauf' : viewName(id, language);
}

function useNavigationRail(activeView: View) {
  const rail = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const reveal = () => {
      const nav = rail.current;
      if (!nav || nav.scrollWidth <= nav.clientWidth) return;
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

// Shared views use the same groups and ordering. Never route a remote ID through a local snapshot.
const sharedViews = new Set<View>(['board', 'ideas', 'whiteboard', 'calendar', 'chat', 'team', 'decisions', 'memory', 'design', 'activity', 'agents']);
const sharedPlanning = primaryViews.filter(({ id }) => sharedViews.has(id));
const sharedGroups = secondaryGroups.map(group => ({ ...group, ids: group.ids.filter(id => sharedViews.has(id)) }))
  .filter(group => group.ids.length);

export function SharedProjectNavigation(props: NavigationProps) {
  const item = navigationItem(props, sharedViewName);
  const en = props.language === 'en';
  const rail = useNavigationRail(props.activeView);
  return <nav ref={rail} className="side-nav" aria-label={en ? 'Shared project' : 'Gemeinsames Projekt'}>
    <div className="nav-primary" role="group" aria-label={en ? 'Planning' : 'Planung'}>
      <span className="nav-other-title" aria-hidden="true">{en ? 'Planning' : 'Planung'}</span>
      {sharedPlanning.map(item)}
    </div>
    <div className="nav-other" role="group" aria-label={en ? 'More views' : 'Weitere Ansichten'}>
      {sharedGroups.map(group => <div key={group.name} className="nav-other-group" role="group"
        aria-label={en ? group.nameEn : group.name}>
        <span className="nav-other-title" aria-hidden="true">{en ? group.nameEn : group.name}</span>
        <div className="nav-other-items">{group.ids.map(id => item(views.find(view => view.id === id)!))}</div>
      </div>)}
    </div>
  </nav>;
}

/** Project context stays above this compact, fully labelled navigation. */
export function WorkspaceNavigation(props: Props) {
  const { language = 'de', onView, onOpenCard, status } = props;
  const item = navigationItem(props);
  const rail = useNavigationRail(props.activeView);
  return <><nav ref={rail} className="side-nav" aria-label={language === 'en' ? 'Main navigation' : 'Hauptnavigation'}>
    <div className="nav-primary" role="group" aria-label={language === 'en' ? 'Planning' : 'Planung'}><span className="nav-other-title" aria-hidden="true">{language === 'en' ? 'Planning' : 'Planung'}</span>{primaryViews.map(item)}</div>
    <div className="nav-other" role="group" aria-label={language === 'en' ? 'More views' : 'Weitere Ansichten'}>{secondaryGroups.map((group) =>
      <div key={group.name} className="nav-other-group" role="group" aria-label={language === 'en' ? group.nameEn : group.name}>
        <span className="nav-other-title" aria-hidden="true">{language === 'en' ? group.nameEn : group.name}</span>
        <div className="nav-other-items">{group.ids.map((id) => item(views.find((view) => view.id === id)!))}</div>
      </div>)}</div>
  </nav>{status ? <div className="sidebar-status" aria-label={language === 'en' ? 'Project status' : 'Projektstatus'}>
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
