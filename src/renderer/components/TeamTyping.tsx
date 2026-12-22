import { useEffect, useRef, useState } from 'react';
import { TYPING_LIFETIME_MS, type DiscussionActivity } from '../../shared/team-typing';
import type { LanguagePreference } from '../language';
import './team-typing.css';

type Scope = { workspaceId: string; projectId: string; memberId: string; topicCardId: string | null };
type Snapshot = { topic: string | null; received: number; activity: DiscussionActivity };

export function useTypingSignals({ workspaceId, projectId, memberId, topicCardId }: Scope, enabled: boolean) {
  const pulse = useRef((_: boolean) => {});
  useEffect(() => {
    if (!enabled || typeof window.studio.setTeamDiscussionTyping !== 'function') return;
    const clientId = crypto.randomUUID();
    let wants = false, sending = false, published = false;
    let last = Number.NEGATIVE_INFINITY;
    let idle: ReturnType<typeof setTimeout> | undefined;
    async function flush() {
      if (sending || (!wants && !published) || (wants && published && Date.now() - last < 2400)) return;
      sending = true;
      published = wants;
      last = Date.now();
      try {
        await window.studio.setTeamDiscussionTyping({ workspaceId, projectId, expectedMemberId: memberId,
          clientId, topicCardId, typing: published });
      } catch { /* Optional, short-lived presence must never affect delivery. */ }
      finally {
        sending = false;
        if (wants !== published) void flush();
      }
    }
    function stop() {
      clearTimeout(idle);
      wants = false;
      void flush();
    }
    function visibility() { if (document.hidden) stop(); }
    pulse.current = active => {
      if (!active || document.hidden) { stop(); return; }
      clearTimeout(idle);
      idle = setTimeout(stop, 4200);
      wants = true;
      void flush();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', stop);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', stop);
      pulse.current = () => {};
      stop();
    };
  }, [enabled, workspaceId, projectId, memberId, topicCardId]);
  return pulse;
}

const copy = {
  de: ['schreibt', 'schreiben', 'Team-Manager antwortet'],
  en: ['is typing', 'are typing', 'Team manager is replying'],
  fr: ['écrit', 'écrivent', 'Le responsable IA répond'],
  'zh-CN': ['正在输入', '正在输入', '团队助手正在回复'],
  ru: ['печатает', 'печатают', 'Менеджер команды отвечает'],
} as const;

export function TeamTyping({ snapshot, language, memberId }: {
  snapshot: Snapshot; language: LanguagePreference; memberId: string;
}) {
  const [, tick] = useState(0);
  const elapsed = Math.max(0, Date.now() - snapshot.received);
  const active = snapshot.activity.people.filter(person => person.id !== memberId && person.visibleForMs > elapsed);
  const manager = snapshot.activity.manager && elapsed < TYPING_LIFETIME_MS;
  const remaining = Math.min(...active.map(person => person.visibleForMs),
    manager ? TYPING_LIFETIME_MS : Infinity) - elapsed;
  useEffect(() => {
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => tick(t => t + 1), remaining + 1);
    return () => clearTimeout(timer);
  }, [remaining, snapshot]);
  if (!active.length && !manager) return null;
  const [one, many, replying] = copy[language];
  return <div role="status" className="team-typing">
    <i aria-hidden="true"><i /><i /><i /></i>
    <span>{active.length > 0 && <>
      {active.slice(0, 2).map((person, i) => <bdi key={person.id}>{i > 0 && ', '}{person.name}</bdi>)}
      {active.length > 2 && ' +' + (active.length - 2)} {active.length === 1 ? one : many}
    </>}{manager && <>{!!active.length && ' · '}{replying}</>}</span>
  </div>;
}
