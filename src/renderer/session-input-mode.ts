import { useEffect, useState } from 'react';
import type { AgentPreset, Session } from '../shared/types';
import type { SessionRunEvidence } from '../shared/session-evidence';

export type SessionInputMode = 'interactive' | 'one-shot' | 'unknown';

/** Fail closed when a running Codex session has no verified launch mode. */
export function inputModeFromEvidence(evidence: SessionRunEvidence | null): SessionInputMode {
  if (!evidence?.launch) return 'unknown';
  return evidence.launch.agentKind === 'codex' && evidence.launch.mode === 'one-shot'
    ? 'one-shot' : 'interactive';
}

export function useSessionInputMode(projectId: string, session: Session | null,
  agentKind: AgentPreset['kind'] | null | undefined): SessionInputMode {
  const [resolved, setResolved] = useState<{ sessionId: string; mode: SessionInputMode } | null>(null);
  useEffect(() => {
    if (!session || session.state !== 'running' || agentKind !== 'codex') return;
    let active = true;
    setResolved(null);
    if (typeof window.studio?.sessionRunEvidence !== 'function') {
      setResolved({ sessionId: session.id, mode: 'unknown' });
      return;
    }
    void window.studio.sessionRunEvidence({ projectId, sessionId: session.id })
      .then((evidence) => { if (active) setResolved({ sessionId: session.id, mode: inputModeFromEvidence(evidence) }); })
      .catch(() => { if (active) setResolved({ sessionId: session.id, mode: 'unknown' }); });
    return () => { active = false; };
  }, [projectId, session?.id, session?.state, agentKind]);
  if (!session || session.state !== 'running' || agentKind !== 'codex') return 'interactive';
  return resolved?.sessionId === session.id ? resolved.mode : 'unknown';
}
