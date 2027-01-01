import { useLayoutEffect, useRef } from 'react';
import { AgentIdentity } from './AgentIdentity';
import { ArrowUpRight, PanelsTopLeft } from 'lucide-react';
import { resultPreviewCopy } from './result-preview-copy';
import type { ProjectSnapshot } from '../../shared/types';
import type { TeamPresenceMember, TeamPresenceView } from '../../shared/team-presence';
import { russianCountForm, type LanguagePreference } from '../language';
import { navigationDestination, navigationGroups, sharedViewName, viewName, type View, type views } from '../project-views';
export { sharedViewName, viewName, views, type View } from '../project-views';

interface Props {
  activeView: View;
  onResults?: () => void;
  resultsActive?: boolean;
  language?: LanguagePreference;
  decisionCount: number | null;
  decisionHasMore?: boolean;
  onView: (view: View) => void;
  onOpenCard?: (cardId: string) => void;
  status?: ProjectNavigationStatus | null;
  teammates?: TeamPresenceMember[];
}

const navigationText = {
  de: {
    viewing: 'Aktuell hier: ', checking: 'offene Einträge werden geprüft', minimum: 'mindestens ',
    open: (n: number) => `${n} offen`, running: (n: number) => `${n} aktive Agentenläufe`,
    shared: 'Gemeinsames Projekt', main: 'Hauptnavigation', more: 'Weitere Ansichten', status: 'Projektstatus',
    sessions: 'Agentensitzungen öffnen', active: (n: number) => `${n} aktiv`,
    runs: (n: number) => n === 1 ? 'Lauf aktiv' : 'Läufe aktiv', cards: (n: number) => n === 1 ? 'Karte' : 'Karten',
  },
  en: {
    viewing: 'Viewing: ', checking: 'checking open items', minimum: 'at least ',
    open: (n: number) => `${n} open`, running: (n: number) => n === 1 ? '1 active agent run' : `${n} active agent runs`,
    shared: 'Shared project', main: 'Main navigation', more: 'More views', status: 'Project status',
    sessions: 'Open agent sessions', active: (n: number) => `${n} active`,
    runs: (n: number) => n === 1 ? 'active run' : 'active runs', cards: (n: number) => n === 1 ? 'card' : 'cards',
  },
  fr: {
    viewing: 'Consulté par : ', checking: 'vérification des décisions en attente', minimum: 'au moins ',
    open: (n: number) => `${n} en attente`, running: (n: number) => n === 1 ? '1 agent actif' : `${n} agents actifs`,
    shared: 'Projet partagé', main: 'Navigation principale', more: 'Autres vues', status: 'État du projet',
    sessions: 'Ouvrir les sessions des agents', active: (n: number) => `${n} ${n > 1 ? 'actives' : 'active'}`,
    runs: (n: number) => n > 1 ? 'exécutions' : 'exécution', cards: (n: number) => n > 1 ? 'cartes' : 'carte',
  },
  'zh-CN': {
    viewing: '正在查看：', checking: '正在检查待处理事项', minimum: '至少 ',
    open: (n: number) => `${n} 项待处理`, running: (n: number) => `${n} 个智能体任务正在运行`,
    shared: '共享项目', main: '主导航', more: '更多视图', status: '项目状态',
    sessions: '打开智能体会话', active: (n: number) => `${n} 个正在运行`,
    runs: () => '个任务运行中', cards: () => '张卡片',
  },
  ru: {
    viewing: 'Сейчас здесь: ', checking: 'проверка открытых вопросов', minimum: 'не менее ',
    open: (n: number) => `${n} ${russianCountForm(n, 'открытый вопрос', 'открытых вопроса', 'открытых вопросов')}`,
    running: (n: number) => `${n} ${russianCountForm(n, 'активный запуск агента', 'активных запуска агентов', 'активных запусков агентов')}`,
    shared: 'Общий проект', main: 'Основная навигация', more: 'Другие разделы', status: 'Статус проекта',
    sessions: 'Открыть сеансы агентов', active: (n: number) => `активных сеансов — ${n}`,
    runs: (n: number) => russianCountForm(n, 'запуск', 'запуска', 'запусков'),
    cards: (n: number) => russianCountForm(n, 'карточка', 'карточки', 'карточек'),
  },
};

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
  return names.length ? `${navigationText[language].viewing}${names.join(', ')}` : '';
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

type NavigationProps = Pick<Props, 'activeView' | 'language' | 'teammates' | 'onView' | 'onResults' | 'resultsActive'>;

function useNavigationRail(activeView: View | 'results') {
  const rail = useRef<HTMLElement>(null);
  // The marker glides from page to page. When it appears, its place is only known after the first picture, and it would grow there.
  useLayoutEffect(() => {
    const nav = rail.current!;
    if (!nav.querySelector('[aria-current="page"]')) nav.removeAttribute('data-marked');
    else if (!nav.hasAttribute('data-marked')) {
      let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => nav.setAttribute('data-marked', '')); });
      return () => cancelAnimationFrame(frame);
    }
  }, [activeView]);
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

function navigationItem({ activeView, resultsActive, language = 'de', decisionCount, decisionHasMore = false, onView, status, teammates = [] }:
  NavigationProps & Partial<Pick<Props, 'decisionCount' | 'decisionHasMore' | 'status'>>, nameFor = viewName) {
  const text = navigationText[language];
  return ({ id, icon: Icon }: typeof views[number]) => {
    const name = nameFor(id, language);
    const runningOnBoard = id === 'board' && Boolean(status?.runningSessions);
    const viewers = id === 'create' ? '' : navigationPresenceLabel(teammates, id, language);
    const baseLabel = id === 'decisions' && decisionCount === null ? `${name}: ${text.checking}`
      : id === 'decisions' && decisionCount ? `${name}: ${decisionHasMore ? text.minimum : ''}${text.open(decisionCount)}`
      : runningOnBoard ? `${name}: ${text.running(status!.runningSessions)}` : name;
    return (
    <button key={id} type="button" className={!resultsActive && activeView === id ? 'nav-item active' : 'nav-item'}
      onClick={() => onView(id)} aria-current={!resultsActive && activeView === id ? 'page' : undefined}
      aria-label={viewers ? `${baseLabel} · ${viewers}` : baseLabel} title={viewers ? `${name} · ${viewers}` : name}>
      <Icon size={18} aria-hidden="true" /><span className="nav-label">{name}</span>
      {runningOnBoard ? <span className="nav-running-indicator" aria-hidden="true" /> : null}
      {id !== 'create' && <NavigationPresenceBadge teammates={teammates} view={id} />}
      {id === 'decisions' && decisionCount === null ? <span className="nav-count" aria-hidden="true">…</span> : null}
      {id === 'decisions' && Boolean(decisionCount) ? <span className="nav-count" aria-hidden="true">{decisionCount}{decisionHasMore ? '+' : ''}</span> : null}
    </button>);
  };
}

function ProjectNavigation(props: NavigationProps & Partial<Props> & { shared?: boolean }) {
  const language = props.language ?? 'de';
  const text = navigationText[language];
  const planning = navigationGroups.find(group => group.id === 'planning')!;
  const item = navigationItem({ ...props, activeView: navigationDestination(props.activeView),
    teammates: props.teammates?.map(member => ({ ...member, view: navigationDestination(member.view) })) },
    props.shared ? sharedViewName : viewName);
  const rail = useNavigationRail(props.resultsActive ? 'results' : props.activeView);
  const label = props.shared ? text.shared : text.main;
  const resultsLabel = resultPreviewCopy(language)('title');
  return <nav ref={rail} className="side-nav" aria-label={label}>
    <div className="nav-primary" role="group" aria-label={planning[language]}>
      <span className="nav-other-title" aria-hidden="true">{planning[language]}</span>
      {planning.items.flatMap(entry => entry.id === 'board' && props.onResults ? [item(entry),
        <button key="results" className={props.resultsActive ? 'nav-item active' : 'nav-item'} type="button"
          aria-label={resultsLabel} title={resultsLabel} aria-current={props.resultsActive ? 'page' : undefined} onClick={props.onResults}>
          <PanelsTopLeft size={18} aria-hidden /><span className="nav-label">{resultsLabel}</span>
        </button>] : [item(entry)])}
    </div>
    <div className="nav-other" role="group" aria-label={text.more}>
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
  const text = navigationText[language];
  return <><ProjectNavigation {...props} />{status ? <div className="sidebar-status" aria-label={text.status}>
    <div className="sidebar-status-summary">
      <button type="button" className="sidebar-sessions-link" onClick={() => onView('activity')}
        aria-label={`${text.sessions}: ${text.active(status.runningSessions)}`}
        title={text.sessions}>
        {status.runningSessions > 0 ? <span className="sidebar-status-live" aria-hidden="true" /> : null}
        <strong>{status.runningSessions}</strong> {text.runs(status.runningSessions)}
        <ArrowUpRight size={12} aria-hidden="true" />
      </button>
      <span className="sidebar-status-separator" aria-hidden="true">·</span>
      <span><strong>{status.activeCards}</strong> {text.cards(status.activeCards)}</span>
    </div>
    {status.firstRunning && onOpenCard ? <button type="button" className="sidebar-running-card" onClick={() => onOpenCard(status.firstRunning!.cardId)} title={`${status.firstRunning.agentName}: ${status.firstRunning.cardTitle}`}><span className="sidebar-running-agent"><AgentIdentity agentId={status.firstRunning.agentId} name={status.firstRunning.agentName} /></span><span aria-hidden="true">→</span><span className="sidebar-running-title">{status.firstRunning.cardTitle}</span></button> : null}
  </div> : null}</>;
}
