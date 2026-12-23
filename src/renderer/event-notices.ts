import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventNotice, EventNoticeChange, EventNoticeStatus, EventNoticeTarget } from '../shared/event-notices';
import type { LanguagePreference } from './language';
import { playNoticeSound } from './notice-sounds';

export const eventNoticeItem = (notice: EventNotice) => ({ id: `event:${notice.key}`, recordedAt: notice.at });

/** The main process finds the events. This window plays the sound, lists them and opens what was clicked. */
export function useEventNotices(language: LanguagePreference, mutedAgentIds: string[], clicked: (target: EventNoticeTarget | null) => void) {
  const [status, setStatus] = useState<EventNoticeStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef({ language, mutedAgentIds, clicked });
  latest.current = { language, mutedAgentIds, clicked };
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (typeof window.studio?.eventNotices !== 'function') return;
    const current = ++request.current;
    const next = await window.studio.eventNotices().catch(() => null);
    if (next && current === request.current) setStatus(next);
  }, []);
  const save = useCallback(async (change: EventNoticeChange) => {
    const current = ++request.current;
    setStatus((old) => old && { ...old, preferences: { ...old.preferences, ...change, events: { ...old.preferences.events, ...change.events } } });
    try {
      const next = await window.studio.saveEventNotices({ language: latest.current.language, mutedAgentIds: latest.current.mutedAgentIds, ...change });
      if (current === request.current) { setStatus(next); setFailed(false); }
    } catch {
      setFailed(true);
      if (current === request.current) await refresh();
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
    const stopSignal = window.studio?.onEventNotice?.((signal) => { playNoticeSound(signal); void refresh(); });
    const stopClicks = window.studio?.onOpenEventNotice?.((target) => { void refresh(); latest.current.clicked(target); });
    return () => { request.current++; stopSignal?.(); stopClicks?.(); };
  }, [refresh]);

  // The words of a notification and the muted agents belong to this window. Without an event there is nothing to pass on.
  const saved = status?.preferences;
  const outdated = Boolean(saved && Object.values(saved.events).some((event) => event.notify || event.sound !== 'off') &&
    (saved.language !== language || saved.mutedAgentIds.join() !== mutedAgentIds.join()));
  useEffect(() => { if (outdated) void save({}); }, [outdated, language, mutedAgentIds, save]);

  return { status, failed, refresh, save };
}
