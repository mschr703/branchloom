import { useCallback, useEffect, useRef, useState } from 'react';
import type { BackgroundReminderStatus, TeamReminderTarget } from '../shared/background-reminders';
import type { LanguagePreference } from './language';
import { allTeamReminderMarks, type TeamReminderPreferences } from './team-calendar-reminders';

const SYNC_MS = 500;
const HOST_WAITS = 5;
const HOST_WAIT_MS = 1_000;

/** What the person already saw in Windows. Without an answer, the bell tells everything itself. */
export async function seenInWindows(): Promise<BackgroundReminderStatus['seen']> {
  try { return (await window.studio.backgroundReminders?.())?.seen; } catch { return undefined; }
}

/** Keeps the copy for closed windows current. Without the switch, nothing leaves this window. */
export function useBackgroundReminders(storage: () => Storage | null, preferences: TeamReminderPreferences,
  language: LanguagePreference) {
  const [status, setStatus] = useState<BackgroundReminderStatus | null>(null);
  const latest = useRef({ preferences, language });
  latest.current = { preferences, language };

  const save = useCallback(async (enabled?: boolean) => {
    const next = await window.studio.saveBackgroundReminders({ ...latest.current, ...allTeamReminderMarks(storage()),
      ...(enabled === undefined ? {} : { enabled }) });
    setStatus(next);
  }, []);
  const refresh = useCallback(async () => {
    if (typeof window.studio?.backgroundReminders === 'function') setStatus(await window.studio.backgroundReminders());
  }, []);

  useEffect(() => { void refresh().catch(() => undefined); }, []);
  const enabled = status?.enabled === true;
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Preferences and finished reminders are stored right after their event.
    const later = () => { clearTimeout(timer); timer = setTimeout(() => { void save().catch(() => undefined); }, SYNC_MS); };
    later();
    window.addEventListener('branchloom:calendar-reminders-changed', later);
    return () => { clearTimeout(timer); window.removeEventListener('branchloom:calendar-reminders-changed', later); };
  }, [enabled, preferences, language]);
  return { status, save, refresh };
}

/** A notification can be older than the event. Read it again before opening anything. */
export function useClickedReminder(ready: boolean,
  open: ((target: { workspaceId: string; projectId: string; eventId: string; startsAt: string }) => void) | undefined,
  failed: (reason: 'eventStale' | 'accessError') => void): void {
  const [target, setTarget] = useState<TeamReminderTarget | null>(null);
  const actions = useRef({ open, failed });
  actions.current = { open, failed };
  useEffect(() => window.studio?.onOpenTeamReminder?.(setTarget), []);
  useEffect(() => {
    if (!target || !ready) return;
    let active = true;
    const { workspaceId, projectId, memberId, eventId } = target;
    void (async () => {
      for (let left = HOST_WAITS; ; left--) {
        try {
          const workspace = await window.studio.teamWorkspace(workspaceId);
          if (workspace.member.id !== memberId || !workspace.projects.some((project) => project.id === projectId && !project.archived))
            return 'eventStale';
          const page = await window.studio.teamCalendarEvents({ workspaceId, projectId, expectedMemberId: memberId });
          return page.events.find((event) => event.id === eventId && !event.cancelledAt &&
            event.participantIds.includes(memberId)) ?? 'eventStale';
        } catch (reason) {
          // The coordinator of a team on this device starts together with this window.
          if (!active || !left || !/Coordinator is unavailable/.test(String(reason))) return 'accessError';
          await new Promise((resolve) => setTimeout(resolve, HOST_WAIT_MS));
        }
      }
    })().then((result) => {
      if (!active) return;
      setTarget(null);
      if (typeof result === 'string') actions.current.failed(result);
      else actions.current.open?.({ workspaceId, projectId, eventId, startsAt: result.startsAt });
    });
    return () => { active = false; };
  }, [target, ready]);
}
