import { useEffect, useRef, useState } from 'react';

export interface ConversationAccessProps {
  workspaceId: string;
  projectId: string;
  expectedMemberId?: string;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

/** Never display a different account while project navigation or a session refresh is in progress. */
export function useTeamConversationAccess<T extends { memberId: string }>(
  { workspaceId, projectId, expectedMemberId }: ConversationAccessProps,
  load: (expectedMemberId?: string) => Promise<T>,
) {
  const identity = JSON.stringify([workspaceId, projectId]);
  const [record, setRecord] = useState<{ identity: string; value?: T; error?: string; interrupted?: boolean }>();
  const [epoch, setEpoch] = useState(0);
  const known = useRef<{ identity: string; memberId: string } | undefined>(undefined);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    if (expectedMemberId) known.current = { identity, memberId: expectedMemberId };
    const refresh = async () => {
      const request = ++sequence;
      const memberId = known.current?.identity === identity ? known.current.memberId : undefined;
      try {
        const value = await load(memberId);
        if (!active || request !== sequence) return;
        if (!value.memberId || memberId && value.memberId !== memberId) throw new Error();
        known.current = { identity, memberId: value.memberId };
        setRecord({ identity, value });
      } catch (reason) {
        if (active && request === sequence) {
          const message = reason instanceof Error ? reason.message : String(reason);
          setRecord({ identity, interrupted: /(?:^|: )Coordinator is unavailable\.$/.test(message),
            error: 'Projektzugriff konnte nicht bestätigt werden. Prüfe Verbindung und Teamkonto.' });
        }
      }
    };
    void refresh();
    const timer = setInterval(refresh, 20_000);
    window.addEventListener('focus', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [identity, expectedMemberId, epoch]);

  const current = record?.identity === identity ? record : undefined;
  const memberId = expectedMemberId ?? (known.current?.identity === identity ? known.current.memberId : undefined);
  const value = !memberId || current?.value?.memberId === memberId ? current?.value : undefined;
  return { value, error: current?.error, interrupted: current?.interrupted, refresh: () => {
    if (!expectedMemberId && current?.error && !current.interrupted) known.current = undefined;
    setEpoch(version => version + 1);
  } };
}
