import type { ReminderLanguage } from './background-reminders';

/** Most urgent first. One moment on one card is announced as the first kind that applies. */
export const EVENT_KINDS = ['question', 'crash', 'check', 'waiting', 'report', 'silent', 'plan', 'free', 'done'] as const;
export type EventKind = typeof EVENT_KINDS[number];
export const NOTICE_SOUNDS = ['off', 'bell', 'drop', 'chord'] as const;
export type NoticeSound = typeof NOTICE_SOUNDS[number];
export const SILENT_MINUTES = 10;

export interface EventChoice { notify: boolean; sound: NoticeSound }
export interface QuietHours { enabled: boolean; start: string; end: string }
export interface EventNoticePreferences {
  events: Record<EventKind, EventChoice>;
  /** 0 to 100, for every sound. */
  volume: number;
  quiet: QuietHours;
  mutedAgentIds: string[];
  language: ReminderLanguage;
}
export type EventNoticeChange = Partial<Omit<EventNoticePreferences, 'events'>> & { events?: Partial<Record<EventKind, EventChoice>> };

/** `id` equals the ID of the same work in the inbox, where the inbox lists it too. */
export interface EventNoticeTarget {
  /** `proposal` is a finished plan of the manager. Its `sourceId` says whether it is about the `board` or the `ideas`. `manager` is what it found when it looked. */
  kind: 'card' | 'qa' | 'workflow' | 'queue' | 'plan' | 'proposal' | 'manager';
  id: string;
  projectId: string;
  sourceId: string;
  /** Only for a proposal or a look of the manager in a team project. */
  team?: { workspaceId: string; expectedMemberId: string };
}
export interface EventNotice {
  key: string;
  kind: EventKind;
  /** Empty if a team project did not tell its name. */
  projectName: string;
  /** Empty for a proposal. The window names it in its own language. */
  title: string;
  at: string;
  open: EventNoticeTarget;
}
export interface EventNoticeStatus {
  preferences: EventNoticePreferences;
  /** Announced since this start of the app and still true. Newest first. */
  recent: EventNotice[];
  /** The operating system did not show the last notification. */
  failed: boolean;
}
export interface EventNoticeSignal { sound: NoticeSound; volume: number }
