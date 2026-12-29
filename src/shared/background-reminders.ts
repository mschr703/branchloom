import type { KnownTeamEvent, TeamReminderPreferences } from './team-reminder-rules';

/** Every language Branchloom offers. The renderer list stays the source for labels. */
export type ReminderLanguage = 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';

/** What Windows put on the screen while somebody used this device. The bell does not announce it a second time. */
export interface SeenReminders {
  /** Named by `teamReminderDelivery`. */
  reminders: string[];
  changes: KnownTeamEvent[];
}

export interface BackgroundReminderStatus {
  /** Only an installed Windows app can start its own check after the user quits it. */
  supported: boolean;
  enabled: boolean;
  /** Windows accepted the scheduled check. This alone does not prove that it runs. */
  scheduled: boolean;
  /** The last check that Windows itself started. Null until that really happened. */
  startedByWindowsAt: string | null;
  lastCheck: { at: string; /** Every saved team answered. */ complete: boolean } | null;
  problem: 'schedule' | 'notification' | 'connections' | null;
  /** Windows said that Do Not Disturb is on. Missing when it is off or unknown. */
  quiet?: true;
  /** By member, because another person can use this device later. Missing until there is something. */
  seen?: Record<string, SeenReminders>;
}

/** Choices made in this window. The main process validates and stores a copy without event text. */
export interface BackgroundReminderChoices {
  /** Present only after the person used the switch. */
  enabled?: boolean;
  preferences: TeamReminderPreferences;
  language: ReminderLanguage;
  dismissed: string[];
  snoozed: Record<string, string>;
  heard: KnownTeamEvent[];
}

export interface TeamReminderTarget {
  workspaceId: string;
  projectId: string;
  memberId: string;
  eventId: string;
  startsAt: string;
}

declare module './types' {
  interface StudioAPI {
    backgroundReminders(): Promise<BackgroundReminderStatus>;
    saveBackgroundReminders(input: BackgroundReminderChoices): Promise<BackgroundReminderStatus>;
    onOpenTeamReminder(callback: (target: TeamReminderTarget) => void): () => void;
  }
}
