import { useEffect, useState } from 'react';
import type { AgentPreset, Session } from '../shared/types';
import type { SessionRunEvidence } from '../shared/session-evidence';

export type SessionInputMode = 'interactive' | 'one-shot' | 'unknown';

/** Fail closed when a running session has no verified input-capable launch mode. */
export function inputModeFromEvidence(evidence: SessionRunEvidence | null): SessionInputMode {
  if (!evidence?.launch) return 'unknown';
  if (evidence.launch.mode === 'one-shot') return 'one-shot';
  return evidence.launch.mode === 'interactive' ||
    (evidence.launch.mode === 'resume' && evidence.launch.agentKind === 'codex')
    ? 'interactive' : 'unknown';
}

export function useSessionInputMode(projectId: string, session: Session | null,
  agentKind: AgentPreset['kind'] | null | undefined): SessionInputMode {
  const [resolved, setResolved] = useState<{ sessionId: string; mode: SessionInputMode } | null>(null);
  useEffect(() => {
    if (!session || session.state !== 'running') return;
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
  if (!session || session.state !== 'running') return 'unknown';
  return resolved?.sessionId === session.id ? resolved.mode : 'unknown';
}
