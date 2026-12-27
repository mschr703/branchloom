import type { ReactNode } from 'react';
import type { TeamPresenceView } from '../shared/team-presence';
import type { LanguagePreference } from './language';
import { Activity, Bot, ChartColumn, BrainCircuit, CalendarDays, Columns3, GitBranch, Globe2, History, Inbox, Lightbulb, MessageCircle, MousePointer2, Network, Settings2, Shapes, TerminalSquare, UsersRound } from 'lucide-react';

/** Usage is part of the history. The team service knows it as activity, see `reportedView`. */
export type View = TeamPresenceView | 'usage' | 'create';

const groups = {
  planning: { de: 'Planung', en: 'Planning', fr: 'Planification', 'zh-CN': '规划', ru: 'Планирование' },
  cooperation: { de: 'Zusammenarbeit', en: 'Collaboration', fr: 'Collaboration', 'zh-CN': '协作', ru: 'Совместная работа' },
  resources: { de: 'Wissen & Entwurf', en: 'Knowledge & design', fr: 'Savoir et conception', 'zh-CN': '知识与设计', ru: 'Знания и дизайн' },
} as const satisfies Record<string, Record<LanguagePreference, string>>;

type Group = keyof typeof groups;
type Entry = Record<LanguagePreference, string> & { group: Group | null; icon: typeof Columns3 };

// Insertion order is navigation order for every distribution and workspace.
const modules = {
  board: { group: 'planning', de: 'Board', en: 'Board', fr: 'Tableau', 'zh-CN': '看板', ru: 'Доска', icon: Columns3 },
  ideas: { group: 'planning', de: 'Ideenraum', en: 'Ideas', fr: 'Idées', 'zh-CN': '创意', ru: 'Идеи', icon: Lightbulb },
  whiteboard: { group: 'planning', de: 'Whiteboard', en: 'Whiteboard', fr: 'Tableau blanc', 'zh-CN': '白板', ru: 'Холст', icon: Network },
  workflows: { group: 'planning', de: 'Workflows', en: 'Workflows', fr: 'Flux de travail', 'zh-CN': '工作流', ru: 'Процессы', icon: GitBranch },
  calendar: { group: 'planning', de: 'Kalender', en: 'Calendar', fr: 'Calendrier', 'zh-CN': '日历', ru: 'Календарь', icon: CalendarDays },
  chat: { group: null, de: 'Projektgespräch', en: 'Project chat', fr: 'Discussion du projet', 'zh-CN': '项目聊天', ru: 'Чат проекта', icon: MessageCircle },
  team: { group: 'cooperation', de: 'Team', en: 'Team', fr: 'Équipe', 'zh-CN': '团队', ru: 'Команда', icon: UsersRound },
  decisions: { group: 'cooperation', de: 'Entscheidungen', en: 'Decisions', fr: 'Décisions', 'zh-CN': '决策', ru: 'Решения', icon: Inbox },
  changelog: { group: 'cooperation', de: 'Verlauf', en: 'History', fr: 'Historique', 'zh-CN': '历史记录', ru: 'История', icon: History },
  memory: { group: 'resources', de: 'Memory', en: 'Memory', fr: 'Mémoire', 'zh-CN': '记忆', ru: 'Память', icon: BrainCircuit },
  create: { group: 'resources', de: 'Erstellen', en: 'Create', fr: 'Créer', 'zh-CN': '创建', ru: 'Создать', icon: Shapes },
  design: { group: 'resources', de: 'Design', en: 'Design', fr: 'Conception', 'zh-CN': '设计', ru: 'Дизайн', icon: MousePointer2 },
  milestones: { group: null, de: 'Meilensteine', en: 'Milestones', fr: 'Jalons', 'zh-CN': '里程碑', ru: 'Вехи', icon: History },
  activity: { group: null, de: 'Aktivität', en: 'Activity', fr: 'Activité', 'zh-CN': '活动', ru: 'Активность', icon: Activity },
  usage: { group: null, de: 'Nutzung', en: 'Usage', fr: 'Utilisation', 'zh-CN': '用量', ru: 'Использование', icon: ChartColumn },
  agents: { group: null, de: 'Agenten', en: 'Agents', fr: 'Agents', 'zh-CN': '智能体', ru: 'Агенты', icon: Bot },
  terminal: { group: null, de: 'Projekt-Terminal', en: 'Project terminal', fr: 'Terminal du projet', 'zh-CN': '项目终端', ru: 'Терминал проекта', icon: TerminalSquare },
  browser: { group: null, de: 'Webvorschau', en: 'Web preview', fr: 'Aperçu web', 'zh-CN': '网页预览', ru: 'Просмотр сайта', icon: Globe2 },
  settings: { group: null, de: 'Einstellungen', en: 'Settings', fr: 'Paramètres', 'zh-CN': '设置', ru: 'Настройки', icon: Settings2 },
} satisfies Record<View, Entry>;

// Retain individual routes for links to a session, presence and navigation guards.
export const historyViews = ['changelog', 'activity', 'usage', 'milestones'] as const;
export function navigationDestination(view: TeamPresenceView): TeamPresenceView;
export function navigationDestination(view: View): Exclude<View, 'usage'>;
export function navigationDestination(view: View): Exclude<View, 'usage'> {
  return view === 'activity' || view === 'usage' || view === 'milestones' ? 'changelog' : view;
}
/** Where the others see this person. */
export const reportedView = (view: View): TeamPresenceView => view === 'usage' ? 'activity' : view === 'create' ? 'design' : view;

export const views = (Object.keys(modules) as View[]).filter((id): id is Exclude<View, 'usage'> => modules[id].group !== null).map(id => ({
  id, name: modules[id].de, icon: modules[id].icon, group: modules[id].group,
}));
export const navigationGroups = (Object.keys(groups) as Group[]).map(id => ({
  id, ...groups[id], items: views.filter(view => view.group === id),
}));

export function viewName(view: View, language: LanguagePreference): string {
  return modules[view][language];
}

export function sharedViewName(id: View, language: LanguagePreference) {
  return viewName(navigationDestination(id), language);
}

/** Adding a new destination requires an implementation for both project sources.
 * Shared code has no local database identifier to fall back to. */
export type ProjectViews = Record<View, () => ReactNode>;
