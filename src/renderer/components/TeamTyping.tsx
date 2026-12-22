import { useEffect, useRef, useState } from 'react';
import { TYPING_VISIBILITY_MS, type DiscussionActivity } from '../../shared/team-typing';
import { russianCountForm, type LanguagePreference } from '../language';
import './team-typing.css';

type Scope = { workspaceId: string; projectId: string; memberId: string; topicCardId: string | null };
export type TypingSnapshot = { topic: string | null; received: number; started: number; activity: DiscussionActivity };

// Include the request itself. A clock adjustment or a suspended window must not extend a signal.
function age({ received, started }: TypingSnapshot) {
  return Math.max(Date.now() - received, performance.now() - started);
}

export function useTypingSignals({ workspaceId, projectId, memberId, topicCardId }: Scope, enabled: boolean) {
  const pulse = useRef((_: boolean) => {});
  useEffect(() => {
    if (!enabled || typeof window.studio.setTeamDiscussionTyping !== 'function') return;
    let current: { clientId: string; started: number; pending: boolean } | undefined;
    let reusableId: string | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    async function send(clientId: string, typing: boolean) {
      try {
        await window.studio.setTeamDiscussionTyping({ workspaceId, projectId, expectedMemberId: memberId,
          clientId, topicCardId, typing });
        return true;
      } catch { return false; } // Presence must never block message delivery.
    }
    function stop() {
      clearTimeout(idle);
      const previous = current;
      if (!previous) return;
      current = undefined;
      // Only reuse a window ID after both requests have finished in order.
      const settled = !previous.pending;
      void send(previous.clientId, false).then(ok => {
        if (ok && settled && !current) reusableId = previous.clientId;
      });
    }
    function visibility() { if (document.hidden) stop(); }
    pulse.current = active => {
      if (!active || document.hidden) { stop(); return; }
      clearTimeout(idle);
      idle = setTimeout(stop, 4200);
      const now = performance.now();
      if (current && (current.pending || now - current.started < 2400)) return;
      const signal = { clientId: current?.clientId ?? reusableId ?? crypto.randomUUID(), started: now, pending: true };
      reusableId = undefined;
      current = signal;
      void send(signal.clientId, true).then(() => {
        signal.pending = false;
        // A stop can reach the coordinator before the start it cancels.
        if (current !== signal) void send(signal.clientId, false);
      });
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
  de: {
    and: ' und ', one: ' schreibt …', many: ' schreiben …', replying: 'Team-Manager bearbeitet eine Frage …',
    others: (n: number) => (['zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'][n - 2] ?? n) + ' weitere',
  },
  en: {
    and: ' and ', one: ' is typing…', many: ' are typing…', replying: 'Team manager is working on a question…',
    others: (n: number) => (['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n - 2] ?? n) + ' others',
  },
  fr: {
    and: ' et ', one: ' écrit…', many: ' écrivent…', replying: 'Le responsable IA traite une question…',
    others: (n: number) => (['deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'][n - 2] ?? n) + ' autres',
  },
  'zh-CN': {
    and: '和', one: '正在输入…', many: '正在输入…', replying: '团队助手正在处理一个问题…',
    others: (n: number) => '另外' + (['两', '三', '四', '五', '六', '七', '八', '九'][n - 2] ?? n) + '人',
  },
  ru: {
    and: ' и ', one: ' печатает…', many: ' печатают…', replying: 'Менеджер команды работает над вопросом…',
    others: (n: number) => n === 2 ? 'ещё двое' : `ещё ${n} ${russianCountForm(n, 'человек', 'человека', 'человек')}`,
  },
};

export function TeamTyping({ snapshot, language, memberId }: {
  snapshot: TypingSnapshot; language: LanguagePreference; memberId: string;
}) {
  const [, tick] = useState(0);
  const { activity } = snapshot;
  const elapsed = age(snapshot);
  const current = elapsed >= 0 && elapsed < TYPING_VISIBILITY_MS;
  const active = current ? activity.people.filter(person => person.id !== memberId && person.visibleForMs > elapsed) : [];
  const manager = current && activity.manager === true;
  const next = manager || active.length ? Math.min(TYPING_VISIBILITY_MS, ...active.map(person => person.visibleForMs)) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      clearTimeout(timer);
      const remaining = next - age(snapshot);
      if (remaining > 0) timer = setTimeout(check, Math.ceil(remaining));
      else tick(t => t + 1);
    }
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [snapshot, next]);
  const [first, second] = active;
  if (!first && !manager) return null;
  const t = copy[language];
  return <div role="status" className="team-typing">
    <i aria-hidden="true"><i /><i /><i /></i>
    <span>{first && <>
      <bdi>{first.name}</bdi>
      {second && <>{t.and}{active.length === 2 ? <bdi>{second.name}</bdi> : t.others(active.length - 1)}</>}
      {second ? t.many : t.one}
    </>}{manager && <>{first && ' · '}{t.replying}</>}</span>
  </div>;
}
