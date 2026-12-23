import type { GlobalInboxItem } from '../shared/global-inbox';

const STORAGE_KEY = 'branchloom:notification-preferences:v1';

/** Sent by the settings search. The notification centre owns these settings and opens them. */
export const OPEN_NOTIFICATION_SETTINGS = 'branchloom:open-notification-settings';

export interface NotificationPreferences {
  teamMessages: boolean;
  teamCardDue: boolean;
  agentRuns: boolean;
  workflows: boolean;
  reviews: boolean;
  updates: boolean;
  mutedAgentIds: string[];
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  teamMessages: true,
  teamCardDue: false,
  agentRuns: true,
  workflows: true,
  reviews: true,
  updates: true,
  mutedAgentIds: [],
};

const booleanKeys = ['teamMessages', 'teamCardDue', 'agentRuns', 'workflows', 'reviews', 'updates'] as const;
const AGENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Local display preference only. The underlying work remains in its source view. */
export function readNotificationPreferences(storage: Pick<Storage, 'getItem'> | null): NotificationPreferences {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    const booleans = Object.fromEntries(booleanKeys.map((key) => [key,
      typeof (saved as Record<string, unknown>)[key] === 'boolean'
        ? (saved as Record<string, boolean>)[key]
        : DEFAULT_NOTIFICATION_PREFERENCES[key],
    ])) as Pick<NotificationPreferences, typeof booleanKeys[number]>;
    const rawAgents = (saved as Record<string, unknown>).mutedAgentIds;
    const mutedAgentIds = Array.isArray(rawAgents) ? [...new Set(rawAgents.filter((id): id is string =>
      typeof id === 'string' && AGENT_ID.test(id)))].slice(0, 100) : [];
    return { ...booleans, mutedAgentIds };
  } catch { return { ...DEFAULT_NOTIFICATION_PREFERENCES }; }
}

export function saveNotificationPreferences(storage: Pick<Storage, 'setItem'> | null, preferences: NotificationPreferences): void {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(preferences)); }
  catch { /* The preference still applies for this app session. */ }
}

export function showInboxNotification(item: GlobalInboxItem, preferences: NotificationPreferences): boolean {
  if (item.agentId && preferences.mutedAgentIds.includes(item.agentId)) return false;
  if (item.kind === 'session') return preferences.agentRuns;
  if (item.kind === 'workflow' || item.kind === 'queue' || item.kind === 'card') return preferences.workflows;
  if (item.kind === 'plan' || item.kind === 'diff' || item.kind === 'qa' || item.kind === 'guest'
    || item.kind === 'design' || item.kind === 'disclosure') return preferences.reviews;
  return false;
}

export function setAgentMuted(preferences: NotificationPreferences, agentId: string, muted: boolean): NotificationPreferences {
  if (!AGENT_ID.test(agentId)) return preferences;
  const mutedAgentIds = preferences.mutedAgentIds.filter((id) => id !== agentId);
  if (muted) mutedAgentIds.push(agentId);
  return { ...preferences, mutedAgentIds: mutedAgentIds.slice(-100) };
}
