import type { ReactNode } from 'react';
import type { TeamPresenceView } from '../shared/team-presence';
import type { LanguagePreference } from './language';
import { Activity, Bot, BrainCircuit, CalendarDays, Columns3, GitBranch, GitCommitHorizontal, Globe2, History, Inbox, Lightbulb, MessageCircle, MousePointer2, Network, Settings2, TerminalSquare, UsersRound } from 'lucide-react';

export type View = TeamPresenceView;

const groups = {
  planning: { de: 'Planung', en: 'Planning' },
  cooperation: { de: 'Zusammenarbeit', en: 'Collaboration' },
  resources: { de: 'Wissen & Entwurf', en: 'Knowledge & design' },
  review: { de: 'Verlauf & Prüfung', en: 'History & review' },
  tools: { de: 'Werkzeuge', en: 'Tools' },
} as const;

type Group = keyof typeof groups;
type Entry = { group: Group; de: string; en: string; icon: typeof Columns3 };

// Insertion order is navigation order for every distribution and workspace.
const modules = {
  board: { group: 'planning', de: 'Board', en: 'Board', icon: Columns3 },
  ideas: { group: 'planning', de: 'Ideenraum', en: 'Ideas', icon: Lightbulb },
  whiteboard: { group: 'planning', de: 'Whiteboard', en: 'Whiteboard', icon: Network },
  workflows: { group: 'planning', de: 'Workflows', en: 'Workflows', icon: GitBranch },
  calendar: { group: 'planning', de: 'Kalender', en: 'Calendar', icon: CalendarDays },
  chat: { group: 'cooperation', de: 'Projektgespräch', en: 'Project chat', icon: MessageCircle },
  team: { group: 'cooperation', de: 'Team', en: 'Team', icon: UsersRound },
  decisions: { group: 'cooperation', de: 'Entscheidungen', en: 'Decisions', icon: Inbox },
  memory: { group: 'resources', de: 'Memory', en: 'Memory', icon: BrainCircuit },
  design: { group: 'resources', de: 'Design', en: 'Design', icon: MousePointer2 },
  milestones: { group: 'resources', de: 'Zeitmaschine', en: 'Timeline', icon: History },
  activity: { group: 'review', de: 'Aktivität', en: 'Activity', icon: Activity },
  changelog: { group: 'review', de: 'Changelog', en: 'Changelog', icon: GitCommitHorizontal },
  agents: { group: 'tools', de: 'Agenten', en: 'Agents', icon: Bot },
  terminal: { group: 'tools', de: 'Projekt-Terminal', en: 'Project terminal', icon: TerminalSquare },
  browser: { group: 'tools', de: 'Webvorschau', en: 'Web preview', icon: Globe2 },
  settings: { group: 'tools', de: 'Einstellungen', en: 'Settings', icon: Settings2 },
} satisfies Record<View, Entry>;

export const views = (Object.keys(modules) as View[]).map(id => ({
  id, name: modules[id].de, icon: modules[id].icon, group: modules[id].group,
}));
export const navigationGroups = (Object.keys(groups) as Group[]).map(id => ({
  id, ...groups[id], items: views.filter(view => view.group === id),
}));

export function viewName(view: View, language: LanguagePreference): string {
  return modules[view][language];
}

export function sharedViewName(id: View, language: LanguagePreference) {
  return id === 'activity' && language === 'de' ? 'Verlauf' : viewName(id, language);
}

/** Adding a new destination requires an implementation for both project sources.
 * Shared code has no local database identifier to fall back to. */
export type ProjectViews = Record<View, () => ReactNode>;
