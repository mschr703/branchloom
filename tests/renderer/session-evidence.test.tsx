// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { RunLaunchEvidence } from '../../src/shared/session-evidence';
import type { Session, StudioAPI } from '../../src/shared/types';
import { SessionEvidencePanel } from '../../src/renderer/components/SessionEvidencePanel';

it('shows only short IDs, types and lengths of selected project knowledge for the current run', async () => {
  const startedAt = '2026-01-01T10:00:00Z';
  const sessions: Session[] = ['new', 'old'].map((id) => ({
    id, projectId: 'project', cardId: 'card', agentId: 'agent', startedAt,
    state: 'exited', endedAt: startedAt, exitCode: 0, output: '',
  }));
  const memory: RunLaunchEvidence['memory'] = [
    { id: '013abcff-1111-4444-8111-111111111111', kind: 'note', fingerprint: 'a'.repeat(64), characters: 41 },
    { id: 'beedddee-2222-4444-8111-111111111111', kind: 'dependency', fingerprint: 'b'.repeat(64), characters: 550 },
  ];
  const sessionRunEvidence: StudioAPI['sessionRunEvidence'] = async ({ sessionId, projectId }) => ({
    projectId, sessionId, cardId: 'card', linkedQa: [],
    launch: {
      sessionId, agentName: 'Local', agentKind: 'custom', mode: 'interactive', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, promptDelivery: 'pty-delayed',
      git: { scope: 'project', head: null, dirty: null, checkedAt: startedAt }, recordedAt: startedAt,
      version: null, versionCheck: 'unchecked', versionCheckedAt: null,
      sources: sessionId === 'new' ? ['card-text', 'card-memory'] : ['card-text'],
      ...(sessionId === 'new' ? { memory } : {}),
    },
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { sessionRunEvidence, cardQaReports: async () => [] });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionEvidencePanel sessions={sessions} archived={false} onOpenQa={vi.fn()} />); });
    expect(host.textContent).toContain('Ausgewähltes Projektwissen');
    expect(host.textContent).toContain('2 Auszüge aus dem Projektwissen');
    expect(host.textContent).toContain('Notiz #013abc · 41 Zeichen');
    expect(host.textContent).toContain('Voraussetzung #beeddd · 550 Zeichen');
    expect(host.textContent).toContain('Übergabe ungeprüft');
    for (const item of memory) {
      expect(host.textContent).not.toContain(item.id);
      expect(host.innerHTML).not.toContain(item.fingerprint);
    }
    await act(async () => {
      const select = host.querySelector('select')!;
      select.value = 'old';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('Kartentitel und Beschreibung');
    expect(host.textContent).not.toContain('Projektwissen');
    expect(host.textContent).not.toContain('#013abc');
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  }
});
