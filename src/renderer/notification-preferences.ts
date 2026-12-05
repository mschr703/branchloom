import type { GlobalInboxItem } from '../shared/global-inbox';

const STORAGE_KEY = 'branchloom:notification-preferences:v1';

export interface NotificationPreferences {
  teamMessages: boolean;
  agentRuns: boolean;
  workflows: boolean;
  reviews: boolean;
  updates: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  teamMessages: true,
  agentRuns: true,
  workflows: true,
  reviews: true,
  updates: true,
};

const preferenceKeys = Object.keys(DEFAULT_NOTIFICATION_PREFERENCES) as (keyof NotificationPreferences)[];

/** Local display preference only. The underlying work remains in its source view. */
export function readNotificationPreferences(storage: Pick<Storage, 'getItem'> | null): NotificationPreferences {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    return Object.fromEntries(preferenceKeys.map((key) => [key,
      typeof (saved as Record<string, unknown>)[key] === 'boolean'
        ? (saved as Record<string, boolean>)[key]
        : DEFAULT_NOTIFICATION_PREFERENCES[key],
    ])) as unknown as NotificationPreferences;
  } catch { return { ...DEFAULT_NOTIFICATION_PREFERENCES }; }
}

export function saveNotificationPreferences(storage: Pick<Storage, 'setItem'> | null, preferences: NotificationPreferences): void {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(preferences)); }
  catch { /* The preference still applies for this app session. */ }
}

export function showInboxNotification(item: GlobalInboxItem, preferences: NotificationPreferences): boolean {
  if (item.kind === 'session') return preferences.agentRuns;
  if (item.kind === 'workflow' || item.kind === 'queue') return preferences.workflows;
  if (item.kind === 'plan' || item.kind === 'diff' || item.kind === 'qa' || item.kind === 'guest') return preferences.reviews;
  return false;
}
