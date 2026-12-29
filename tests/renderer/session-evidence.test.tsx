// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { RunLaunchEvidence } from '../../src/shared/session-evidence';
import type { Session, StudioAPI } from '../../src/shared/types';
import { SessionEvidencePanel } from '../../src/renderer/components/SessionEvidencePanel';

it('shows only short IDs, types and lengths of selected project knowledge for the current run', async () => {
  const startedAt = '2026-01-01T10:00:00Z';
  const sessions: Session[] = ['new', 'written', 'argument', 'old'].map((id) => ({
    id, projectId: 'project', cardId: 'card', agentId: 'agent', startedAt,
    state: id === 'new' ? 'stopped' : 'exited', endedAt: startedAt, exitCode: id === 'new' ? null : 0, output: '',
  }));
  const memory: RunLaunchEvidence['memory'] = [
    { id: '013abcff-1111-4444-8111-111111111111', kind: 'note', fingerprint: 'a'.repeat(64), characters: 41,
      git: { commit: 'd'.repeat(40), state: 'missing-files' } },
    { id: 'beedddee-2222-4444-8111-111111111111', kind: 'dependency', fingerprint: 'b'.repeat(64), characters: 550 },
    { id: '120abcff-1111-4444-8111-111111111111', kind: 'decision', fingerprint: 'c'.repeat(64), characters: 34 },
  ];
  const sessionRunEvidence: StudioAPI['sessionRunEvidence'] = async ({ sessionId, projectId }) => ({
    projectId, sessionId, cardId: 'card', linkedQa: [],
    ...(sessionId !== 'old' ? { startPackage: { characters: 1_900, left: [{ id: 'whiteboard' as const, reason: 'chosen' as const }],
      parts: [{ id: 'title' as const, characters: 40 }, { id: 'pictures' as const, characters: 120, count: 1 },
        { id: 'criteria' as const, characters: 300, count: 3 }] } } : {}),
    ...(sessionId === 'new' ? { tokens: { inputTokens: 650, cachedInputTokens: 500, outputTokens: 52 } } : {}),
    launch: {
      sessionId, agentName: 'Local', agentKind: 'custom', mode: sessionId === 'argument' ? 'one-shot' : 'interactive', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0,
      promptDelivery: sessionId === 'argument' ? 'argv' : sessionId === 'written' ? 'pty-written' : 'pty-delayed',
      git: { scope: 'project', head: null, dirty: null, checkedAt: startedAt }, recordedAt: startedAt,
      version: null, versionCheck: 'unchecked', versionCheckedAt: null,
      sources: sessionId === 'new' ? ['card-text', 'task-revision', 'linked-whiteboard', 'card-memory'] : ['card-text'],
      ...(sessionId === 'new' ? { memory } : {}),
    },
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { sessionRunEvidence, cardQaReports: async () => [] });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionEvidencePanel sessions={sessions} archived={false} onOpenQa={vi.fn()} />); });
    // The exact list of parts replaces the rough sources of older runs.
    expect(host.textContent).toContain('VorbereitetTitel, Bilder vom Testen (1) und Abnahmekriterien (3) · 1.900 Zeichen. Nicht dabei: Notizen vom Whiteboard (abgewählt).');
    expect(host.textContent).not.toMatch(/Mitgegeben|An den lokalen Prozess übergeben|Ins Terminal geschrieben/);
    expect(host.textContent).not.toContain('Eingabequellen');
    expect(host.textContent).toContain('Git dddddddddd · Mindestens eine Datei fehlt');
    expect(host.textContent).toContain('3 Auszüge aus dem Projektwissen');
    expect(host.textContent).toContain('Entscheidung #120abc · 34 Zeichen');
    expect(host.textContent).toContain('702 Token');
    expect(host.textContent).toContain('500 aus Cache');
    expect(host.textContent).toContain('Notiz #013abc · 41 Zeichen');
    expect(host.textContent).toContain('Voraussetzung #beeddd · 550 Zeichen');
    expect(host.textContent).toContain('Übergabe ungeprüft');
    for (const item of memory) {
      expect(host.textContent).not.toContain(item.id);
      expect(host.innerHTML).not.toContain(item.fingerprint);
    }
    const choose = (id: string) => act(async () => {
      const select = host.querySelector('select')!;
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await choose('written');
    expect(host.textContent).toContain('Ins Terminal geschriebenTitel, Bilder vom Testen (1)');
    expect(host.textContent).toContain('Empfang durch das Programm ungeprüft.');
    expect(host.textContent).not.toContain('An den lokalen Prozess übergeben');
    await choose('argument');
    expect(host.textContent).toContain('Als Starttext übergebenTitel, Bilder vom Testen (1)');
    expect(host.textContent).toContain('dessen Verarbeitung ungeprüft');
    await choose('old');
    expect(host.textContent).not.toContain('Bilder vom Testen');
    expect(host.textContent).toContain('EingabequellenKartentitel und Beschreibung');
    expect(host.textContent).not.toContain('Mitgegeben');
    expect(host.textContent).not.toContain('Projektwissen');
    expect(host.textContent).not.toContain('Git dddddddddd');
    expect(host.textContent).not.toContain('#013abc');
    expect(host.textContent).not.toContain('702 Token');
    expect(host.textContent).toContain('Tokenverbrauch unbekannt');
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  }
});
