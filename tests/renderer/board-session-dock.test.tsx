// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { BoardSessionDock, sessionOutputPreview } from '../../src/renderer/components/BoardSessionDock';
import { observedSessionActivity, observedSessionSteps, readableSessionOutput } from '../../src/renderer/activity-transcript';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { sessionAttention, workflowAttentionForSession } from '../../src/renderer/session-dock-model';
import { inputModeFromEvidence } from '../../src/renderer/session-input-mode';
import type { ProjectSnapshot, Session, SessionEvent } from '../../src/shared/types';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';
import type { HostedTeamMemberActivity } from '../../src/main/team-local-service';
import type { WorkflowRunEvidence } from '../../src/shared/workflow-evidence';

const startedAt = '2026-01-01T12:30:00.000Z';
const session: Session = { id: 'run', projectId: 'p', cardId: 'card', agentId: 'agent', state: 'running', startedAt, endedAt: null, exitCode: null, output: '' };
const base = {
  project: { id: 'p', name: 'Sample', path: 'C:\\sample', createdAt: startedAt },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'p', columnId: 'todo', title: 'Review invitation flow', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: startedAt, updatedAt: startedAt, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [],
  workflows: [],
  notes: [],
} as ProjectSnapshot;

beforeEach(() => localStorage.clear());

it('counts active and at most three recent saved local runs in the collapsed header', () => {
  const finished = Array.from({ length: 5 }, (_, index): Session => ({ ...session, id: `finished-${index}`,
    state: 'exited', endedAt: `2026-01-01T12:3${index}:00.000Z`, exitCode: 0 }));
  const saved = renderToStaticMarkup(<BoardSessionDock snapshot={{ ...base, sessions: finished }} onOpenSession={() => undefined} />);
  expect(saved).toContain('0 aktiv · 3 zuletzt');
  expect(saved).toContain('aria-label="Agentensitzungen: 0 aktive lokale Läufe, 3 zuletzt gespeicherte lokale Läufe; ausklappen"');
  const withActive = renderToStaticMarkup(<BoardSessionDock snapshot={{ ...base, sessions: [session, ...finished] }} onOpenSession={() => undefined} />);
  expect(withActive).toContain('1 aktiv · 3 zuletzt');
  expect(withActive).toContain('1 aktiver lokaler Lauf');
  const memberActivity: HostedTeamMemberActivity = { ownerMemberId: 'owner', observedAt: startedAt, truncated: true,
    runs: [{ runId: 'member-run', cardId: 'card', actorId: 'member', actorName: 'Colleague',
      state: 'running', updatedAt: startedAt, stopRequestedAt: null }], recent: [] };
  const withTeam = renderToStaticMarkup(<BoardSessionDock snapshot={{ ...base, sessions: [session, ...finished] }}
    memberActivity={memberActivity} onOpenSession={() => undefined} />);
  expect(withTeam).toContain('1 lokal aktiv · 3 lokal zuletzt · 1+ Team-Meldungen');
  expect(withTeam).toContain('1 oder mehr Team-Meldungen');
});

it('shows review or failure only when a saved state supports it', () => {
  expect(sessionAttention(session, null)).toBeNull();
  expect(sessionAttention({ ...session, state: 'exited' }, null)).toBeNull();
  expect(sessionAttention({ ...session, state: 'exited' }, {
    workflowId: 'w', workflowName: 'Check', states: ['needs_review'], summary: 'Review recorded',
  })?.kind).toBeUndefined();
  expect(sessionAttention({ ...session, state: 'exited' }, {
    workflowId: 'w', workflowName: 'Check', states: ['needs_review'], summary: 'Review recorded',
  }, true)?.kind).toBe('review');
  expect(sessionAttention({ ...session, state: 'failed', exitCode: 2 }, null)?.detail).toContain('Exit-Code 2');
});

it('finds the exact run review wait even when a newer workflow owns the card signal', async () => {
  const finished = { ...session, state: 'exited' as const, endedAt: '2026-01-01T12:40:00.000Z' };
  const step = { id: 'step', columnId: 'todo', agentId: 'agent', requireApproval: false };
  const review = { id: 'review', projectId: 'p', name: 'Release review', cardIds: ['card'], steps: [step],
    state: 'paused' as const, currentStep: 0, createdAt: startedAt, updatedAt: '2026-01-01T12:41:00.000Z' };
  const newer = { ...review, id: 'newer', name: 'Other workflow', state: 'running' as const,
    updatedAt: '2026-01-01T12:42:00.000Z' };
  const run = { id: 'run', agentName: 'Codex', state: 'exited' as const, startedAt, endedAt: finished.endedAt, exitCode: 0 };
  const evidence: Record<string, WorkflowRunEvidence> = {
    review: { projectId: 'p', workflowId: 'review', moreAvailable: false,
      rows: [{ stepIndex: 0, cardId: 'card', cardTitle: null, state: 'needs_review', session: run, missingSession: false }] },
    newer: { projectId: 'p', workflowId: 'newer', moreAvailable: false,
      rows: [{ stepIndex: 0, cardId: 'card', cardTitle: null, state: 'complete',
        session: { ...run, id: 'different-run' }, missingSession: false }] },
  };
  const attention = workflowAttentionForSession(finished, [review, newer], evidence);
  expect(attention?.kind).toBe('review');
  expect(attention?.detail).toContain('Release review');
  expect(attention?.detail).toContain('Schritt 1');
  expect(workflowAttentionForSession({ ...finished, id: 'other' }, [review, newer], evidence)).toBeNull();
  expect(workflowAttentionForSession({ ...finished, state: 'running' }, [review, newer], evidence)).toBeNull();
  expect(workflowAttentionForSession(finished, [review, newer], { ...evidence, review: { ...evidence.review!, projectId: 'other' } })).toBeNull();

  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [finished], workflows: [review, newer] }}
      workflowEvidence={evidence} onOpenSession={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.querySelector('.board-session-agent')?.getAttribute('data-attention')).toBe('review');
    expect(host.querySelector('.board-session-agent-state')?.textContent).toContain('Review nötig');
    expect(host.querySelector('.board-session-attention')?.textContent).toContain('Release review');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('distinguishes a stored manual wait from a review wait for the selected session', () => {
  const finished = { ...session, state: 'exited' as const };
  const workflow = { id: 'manual', projectId: 'p', name: 'Human check', cardIds: ['card'],
    steps: [{ id: 'step', columnId: 'todo', agentId: 'agent', requireApproval: false }],
    state: 'paused' as const, currentStep: 0, createdAt: startedAt, updatedAt: startedAt };
  const evidence: Record<string, WorkflowRunEvidence> = { manual: { projectId: 'p', workflowId: 'manual', moreAvailable: false,
    rows: [{ stepIndex: 0, cardId: 'card', cardTitle: null, state: 'manual_wait', missingSession: false,
      session: { id: 'run', agentName: 'Codex', state: 'exited', startedAt, endedAt: startedAt, exitCode: 0 } }] } };
  expect(workflowAttentionForSession(finished, [workflow], evidence)).toMatchObject({ kind: 'manual', title: 'Manueller Schritt offen' });
});

it('follows a new saved card run of the selected agent without inventing progress', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onShowCard = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const nextCard = { ...base.cards[0]!, id: 'next-card', title: 'Verify the next flow' };
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [session], cards: [...base.cards, nextCard] }} onOpenSession={() => undefined} onShowCard={onShowCard} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-session-follow button')].find((button) => button.textContent === 'Agent folgen')!.click(); });
    expect(onShowCard).toHaveBeenLastCalledWith('card');
    const later = { ...session, id: 'later-run', cardId: 'next-card', startedAt: '2026-01-01T12:40:00.000Z' };
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'exited' }, later], cards: [...base.cards, nextCard] }} onOpenSession={() => undefined} onShowCard={onShowCard} />); });
    expect(onShowCard).toHaveBeenLastCalledWith('next-card');
    expect(host.querySelector('.board-session-detail')?.textContent).toContain('Verify the next flow');
    expect(host.querySelector('.board-session-detail')?.textContent).not.toContain('70%');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('can filter to an older agent even while newer sessions exist', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const older = { ...session, id: 'older', agentId: 'old', state: 'exited' as const, startedAt: '2026-01-01T10:00:00.000Z' };
  const newer = [1, 2, 3].map((index) => ({ ...session, id: `new-${index}`, agentId: `new-agent-${index}`,
    state: 'exited' as const, startedAt: `2026-01-01T12:0${index}:00.000Z` }));
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [older, ...newer],
      agents: [...base.agents, { ...base.agents[0]!, id: 'old', name: 'Older Agent', kind: 'claude', role: 'design' }] }} onOpenSession={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.querySelector('.board-session-agent-list')?.textContent).not.toContain('Older Agent');
    const filter = host.querySelector<HTMLSelectElement>('select[aria-label="Agent filtern"]')!;
    await act(async () => { filter.value = 'old'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector('.board-session-agent-list')?.textContent).toContain('Older Agent');
    expect(filter.selectedOptions[0]?.textContent).toBe('Older Agent · Claude Code · Design');
    expect(host.querySelectorAll('.board-session-agent .agent-identity[data-kind="claude"][data-role="design"]')).toHaveLength(1);
    expect(host.querySelector('.board-session-source .agent-identity')?.textContent).toBe('Older Agent');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('keeps recently completed runs inspectable while another agent is active', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenSession = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const finished = { ...session, id: 'finished', state: 'exited' as const,
    startedAt: '2026-01-01T10:00:00.000Z', endedAt: '2026-01-01T12:35:00.000Z', output: 'Checked synthetic diff' };
  const older = { ...finished, id: 'older', startedAt: '2026-01-01T11:00:00.000Z',
    endedAt: '2026-01-01T11:30:00.000Z', output: 'Older result' };
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [older, session, finished] }} onOpenSession={onOpenSession} />); });
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.board-session-agent')];
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Läuft'), expect.stringContaining('Checked synthetic diff'), expect.stringContaining('Older result'),
    ]);
    await act(async () => { rows[1]!.click(); });
    expect(host.querySelector('.board-session-detail')?.textContent).toContain('Checked synthetic diff');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-detail header button')!.click(); });
    expect(onOpenSession).toHaveBeenLastCalledWith('card', 'finished');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('shows only the selected finished run Git snapshot and opens its card for current diff review', async () => {
  const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  const result = { sessionId: 'run', projectId: 'p', cardId: 'card', launch: null, linkedQa: [],
    gitResult: { git: { scope: 'card-worktree', head: 'a'.repeat(40), dirty: true, checkedAt: startedAt },
      files: ['src/result.ts'], fileCount: 1, truncated: false, preexistingChanges: false } };
  const sessionRunEvidence = vi.fn().mockResolvedValue(result);
  Object.defineProperty(window, 'studio', { configurable: true, value: { sessionRunEvidence } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenSession = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [session] }} onOpenSession={onOpenSession} />); });
    expect(host.querySelector('.board-session-git-result')).toBeNull();
    const finished = { ...session, state: 'exited' as const, endedAt: '2026-01-01T12:40:00.000Z' };
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [finished] }} onOpenSession={onOpenSession} />); });
    if (host.querySelector<HTMLButtonElement>('.board-session-toggle')?.getAttribute('aria-expanded') !== 'true')
      await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    const gitResult = host.querySelector('.board-session-git-result');
    expect(gitResult?.textContent).toContain('src/result.ts');
    expect(gitResult?.textContent).toContain('belegt nicht, wer die Dateien geändert hat');
    await act(async () => { gitResult?.querySelector<HTMLButtonElement>('button')?.click(); });
    expect(onOpenSession).toHaveBeenLastCalledWith('card', 'run');

    sessionRunEvidence.mockResolvedValue({ ...result, cardId: 'another-card' });
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...finished, id: 'later-run' }] }} onOpenSession={onOpenSession} />); });
    expect(host.querySelector('.board-session-git-result')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('refreshes a stopped run when its exact Git evidence arrives after process exit', async () => {
  const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  let eventSink: ((event: SessionEvent) => void) | null = null;
  const baseEvidence = { sessionId: 'run', projectId: 'p', cardId: 'card', launch: null, linkedQa: [], gitResult: null };
  const sessionRunEvidence = vi.fn().mockResolvedValue(baseEvidence);
  Object.defineProperty(window, 'studio', { configurable: true, value: { sessionRunEvidence,
    onSessionEvent: (callback: (event: SessionEvent) => void) => { eventSink = callback; return () => { eventSink = null; }; } } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'stopped' }] }} onOpenSession={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.querySelector('.board-session-git-result')).toBeNull();
    sessionRunEvidence.mockResolvedValue({ ...baseEvidence, gitResult: { git: { scope: 'project', head: 'a'.repeat(40),
      dirty: true, checkedAt: startedAt }, files: ['stopped.txt'], fileCount: 1, truncated: false, preexistingChanges: false } });
    await act(async () => { eventSink?.({ sessionId: 'run', cardId: 'card', type: 'evidence', data: 'Git result recorded' }); });
    expect(host.querySelector('.board-session-git-result')?.textContent).toContain('stopped.txt');
    const calls = sessionRunEvidence.mock.calls.length;
    await act(async () => { eventSink?.({ sessionId: 'other', cardId: 'card', type: 'evidence', data: 'Git result recorded' }); });
    expect(sessionRunEvidence).toHaveBeenCalledTimes(calls);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('shows only QA reports linked to the selected run and opens their saved source', async () => {
  const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  const sessionRunEvidence = vi.fn().mockResolvedValue({ sessionId: 'run', projectId: 'p', cardId: 'card', launch: null,
    linkedQa: [{ reportId: 'report-1', linkedAt: startedAt, status: 'passed', startedAt,
      endedAt: '2026-01-01T12:40:00.000Z', requestedUrl: 'http://127.0.0.1:5181/', viewportWidth: 1280, viewportHeight: 800 },
    { reportId: 'report-2', linkedAt: startedAt, status: 'failed', startedAt,
      endedAt: '2026-01-01T12:41:00.000Z', requestedUrl: 'http://127.0.0.1:5181/', viewportWidth: 430, viewportHeight: 760 }] });
  Object.defineProperty(window, 'studio', { configurable: true, value: { sessionRunEvidence } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenQaReport = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'exited', endedAt: '2026-01-01T12:36:00.000Z' }] }}
      onOpenSession={() => undefined} onOpenQaReport={onOpenQaReport} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(sessionRunEvidence).toHaveBeenCalledWith({ projectId: 'p', sessionId: 'run' });
    expect(host.querySelector('.board-session-linked-qa')?.textContent).toContain('Ohne erfasste Fehler');
    expect(host.querySelector('.board-session-linked-qa li[data-status="failed"]')?.textContent).toContain('Mit Fehlern');
    expect(host.querySelector('.board-session-linked-qa')?.textContent).toContain('Manuell verknüpfte Berichte');
    expect(host.querySelector('.board-session-linked-qa')?.textContent).not.toContain('http://127.0.0.1');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-session-linked-qa button')].find((button) => button.textContent === 'Bericht öffnen')!.click(); });
    expect(onOpenQaReport).toHaveBeenCalledWith('card', 'report-1');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('does not show a QA result when the evidence belongs to another card', async () => {
  const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: { sessionRunEvidence: vi.fn().mockResolvedValue({
    sessionId: 'run', projectId: 'p', cardId: 'other-card', launch: null,
    linkedQa: [{ reportId: 'foreign-report', status: 'passed' }],
  }) } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'exited' }] }} onOpenSession={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.querySelector('.board-session-linked-qa')).toBeNull();
    expect(host.querySelector('.board-session-context-body')?.textContent).toContain('Laufbelege sind gerade nicht verfügbar');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('stays closed for a new run and keeps the finished session visible once it is open', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onOpenSession = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={base} onOpenSession={onOpenSession} />); });
    expect(host.querySelector('.board-session-toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).not.toContain('Noch keine Agentensitzung');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.textContent).toContain('Noch keine Agentensitzung');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [session] }} onOpenSession={onOpenSession} />); });
    // A run that starts by itself never takes room from the board.
    expect(host.querySelector('.board-session-toggle')?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.textContent).toContain('Review invitation flow');
    expect(host.textContent).toContain('Codex');
    expect(host.querySelector('.board-session-detail pre')?.textContent).toContain('Noch keine Ausgabe');
    expect(host.querySelector<HTMLButtonElement>('.board-session-detail header button')?.textContent).toBe('Sitzung öffnen');
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, output: '\u001b[32mread\u001b[0m file.ts\nedit filter\ncheck preview\n' }] }} onOpenSession={onOpenSession} />); });
    expect(host.querySelector('.board-session-detail pre')?.textContent).toBe('read file.ts\nedit filter\ncheck preview');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-detail button')!.click(); });
    expect(onOpenSession).toHaveBeenCalledWith('card', 'run');
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'exited' }] }} onOpenSession={onOpenSession} />); });
    expect(host.textContent).toContain('0 aktiv');
    expect(host.querySelector('.board-session-agent')?.textContent).toContain('Beendet');
    expect(host.querySelector<HTMLButtonElement>('.board-session-detail header button')?.textContent).toBe('Sitzung öffnen');
    expect(host.querySelector('.board-session-agent')?.textContent).toContain('Review invitation flow');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('offers live input only after verified interactive launch evidence', async () => {
  const oneShot = { launch: { agentKind: 'codex', mode: 'one-shot' } } as SessionRunEvidence;
  const interactive = { launch: { agentKind: 'codex', mode: 'interactive' } } as SessionRunEvidence;
  expect(inputModeFromEvidence(null)).toBe('unknown');
  expect(inputModeFromEvidence(oneShot)).toBe('one-shot');
  expect(inputModeFromEvidence(interactive)).toBe('interactive');
  expect(inputModeFromEvidence({ launch: { agentKind: 'custom', mode: 'one-shot' } } as SessionRunEvidence)).toBe('one-shot');
  expect(inputModeFromEvidence({ launch: { agentKind: 'codex', mode: 'resume' } } as SessionRunEvidence)).toBe('interactive');
  expect(inputModeFromEvidence({ launch: { agentKind: 'custom', mode: 'resume' } } as SessionRunEvidence)).toBe('unknown');
  const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    sessionRunEvidence: vi.fn().mockImplementation(({ sessionId }: { sessionId: string }) => Promise.resolve(sessionId === 'later-run' ? interactive : oneShot)),
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [session] }} onOpenSession={() => undefined} />); });
    expect(host.querySelector<HTMLButtonElement>('.board-session-detail header button')?.textContent).toBe('Sitzung öffnen');
    const later = { ...session, id: 'later-run', startedAt: '2026-01-01T12:40:00.000Z' };
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [later] }} onOpenSession={() => undefined} />); });
    expect(host.querySelector<HTMLButtonElement>('.board-session-detail header button')?.textContent).toBe('Agent lenken');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('limits the dock preview to the latest three readable lines', () => {
  expect(sessionOutputPreview('old\nsecond\nthird\nfourth\n')).toBe('second\nthird\nfourth');
  expect(sessionOutputPreview('x'.repeat(600))).toHaveLength(480);
  expect(sessionOutputPreview('read file.ts\n{"type":"item.updated","private":"data"}\nedit file.ts')).toBe('read file.ts\nedit file.ts');
});

it('shows only a recorded output timestamp and keeps historical output time unknown', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const output = 'Read synthetic route\n';
    const lastOutputAt = '2026-01-01T12:32:00.000Z';
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [{ ...session, output, lastOutputAt }] }} onOpenSession={() => undefined} />); });
    expect(host.querySelector('.board-session-agent-copy .board-session-output-time time')?.getAttribute('datetime')).toBe(lastOutputAt);
    expect(host.querySelector('.board-session-timeline-heading time')?.getAttribute('datetime')).toBe(lastOutputAt);
    expect(host.querySelector('.board-session-timeline')?.textContent).toContain('keinen gespeicherten Einzelzeitpunkt');
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, output, lastOutputAt: null }] }} onOpenSession={() => undefined} />); });
    expect(host.querySelector('.board-session-agent-copy')?.textContent).toContain('Ausgabezeit nicht erfasst');
    expect(host.querySelector('.board-session-timeline-heading')?.textContent).toContain('Ausgabezeit nicht erfasst');
    expect(host.querySelector('.board-session-timeline-heading time')).toBeNull();
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [session] }} onOpenSession={() => undefined} />); });
    expect(host.querySelector('.board-session-agent-copy .board-session-output-time')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('keeps recent CLI output in order without assigning invented line times', () => {
  expect(observedSessionSteps('old\n\u001b[32mread file.ts\u001b[0m\n{"type":"item.updated","private":"data"}\nedit file.ts\ncheck preview\n'))
    .toEqual(['read file.ts', 'edit file.ts', 'check preview']);
  expect(observedSessionSteps('repeat\nrepeat')).toEqual(['repeat', 'repeat']);
  expect(observedSessionSteps('abc', 0)).toEqual([]);
  expect(observedSessionSteps('x'.repeat(250))).toEqual([`${'x'.repeat(177)}…`]);
});

it('shows lifecycle times, observed lines and failed state without treating output as completion', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [{ ...session, state: 'failed', endedAt: '2026-01-01T12:34:00.000Z', output: 'read route\ncheck layout\n' }] }} onOpenSession={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    const timeline = host.querySelector('.board-session-timeline')!;
    expect(timeline.textContent).toContain('Laufmeldungen und Zeiten');
    expect((timeline as HTMLDetailsElement).open).toBe(false);
    expect(host.querySelector('.board-session-now')?.textContent).toContain('Zuletzt aufgezeichnetcheck layout');
    await act(async () => { timeline.querySelector('summary')!.click(); });
    expect((timeline as HTMLDetailsElement).open).toBe(true);
    expect(timeline.textContent).toContain('read route');
    expect(timeline.textContent).toContain('check layout');
    expect(timeline.textContent).toContain('Lauf fehlgeschlagen');
    expect([...timeline.querySelectorAll('time')].map((node) => node.dateTime)).toEqual([startedAt, '2026-01-01T12:34:00.000Z']);
    expect(timeline.querySelectorAll('[aria-label="Zeitpunkt nicht gespeichert"]')).toHaveLength(2);
    expect(timeline.textContent).toContain('keinen gespeicherten Einzelzeitpunkt');
    expect(timeline.textContent).not.toContain('fertig umgesetzt');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('keeps local output separate from owner-visible coordinator member reports', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenSession = vi.fn();
  const onOpenMemberCard = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const memberActivity: HostedTeamMemberActivity = { ownerMemberId: 'owner', observedAt: startedAt,
    truncated: false, runs: [{ runId: 'member-run', cardId: 'card', actorId: 'member',
      actorName: 'Colleague', state: 'running', updatedAt: startedAt, stopRequestedAt: null }], recent: [] };
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [{ ...session, output: 'edited local.ts' }] }}
      memberActivity={memberActivity} onOpenSession={onOpenSession} onOpenMemberCard={onOpenMemberCard} />); });
    expect(host.textContent).toContain('1 lokal aktiv · 0 lokal zuletzt · 1 Team-Meldung');
    expect(host.textContent).toContain('edited local.ts');
    expect(host.textContent).toContain('Colleague');
    expect(host.querySelector('.board-session-member-reports')?.textContent).not.toContain('edited local.ts');
    expect(host.querySelector('.board-session-member-marker')).not.toBeNull();
    expect(host.querySelector('.board-session-member-reports .board-session-running')).toBeNull();
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('.board-session-scope button')[2]!.click(); });
    expect(host.querySelector('.board-session-layout')).toBeNull();
    expect(host.textContent).toContain('Laufend gemeldet');
    expect(host.textContent).toContain('letzte Meldung');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-member-row')!.click(); });
    expect(onOpenMemberCard).toHaveBeenCalledWith('card');
    expect(onOpenSession).not.toHaveBeenCalled();
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('.board-session-scope button')[1]!.click(); });
    expect(host.querySelector('.board-session-member-reports')).toBeNull();
    expect(host.querySelector('.board-session-layout')).not.toBeNull();
    await act(async () => { root.render(<BoardSessionDock snapshot={base} memberActivity={null}
      memberActivityError onOpenSession={onOpenSession} onOpenMemberCard={onOpenMemberCard} />); });
    expect(host.textContent).not.toContain('Colleague');
    expect(host.textContent).toContain('Team-Meldungen sind derzeit nicht verfügbar');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.querySelector<HTMLButtonElement>('.board-session-toggle')?.textContent)
      .toContain('Team-Meldungen nicht verfügbar');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('shows an old owner-visible running report as uncertain while retaining its card action', () => {
  const memberActivity: HostedTeamMemberActivity = { ownerMemberId: 'owner', observedAt: '2026-01-01T12:31:00.000Z',
    truncated: false, runs: [{ runId: 'member-run', cardId: 'card', actorId: 'member', actorName: 'Colleague',
      state: 'running', updatedAt: startedAt, stopRequestedAt: null }],
    recent: [{ runId: 'finished-run', cardId: 'card', actorId: 'member', actorName: 'Colleague',
      state: 'failed', updatedAt: startedAt, exitCode: 1 }] };
  const html = renderToStaticMarkup(<BoardSessionDock startOpen snapshot={{ ...base, sessions: [session] }} memberActivity={memberActivity}
    onOpenSession={() => undefined} onOpenMemberCard={() => undefined} />);
  expect(html).toContain('Zustand ungewiss · keine aktuelle Meldung');
  expect(html).toContain('data-freshness="stale"');
  expect(html).toContain('Review invitation flow');
  expect(html).toContain('Fehlgeschlagen gemeldet');
  expect(html).toContain('Abschluss gemeldet');
});

it('opens again only for someone who left it open', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement('div'));
  const toggle = () => host.querySelector<HTMLButtonElement>('.board-session-toggle')!;
  const visit = async (check: () => Promise<void>) => {
    const root = createRoot(host);
    await act(async () => { root.render(<BoardSessionDock snapshot={{ ...base, sessions: [session] }} onOpenSession={() => undefined} />); });
    try { await check(); } finally { await act(async () => { root.unmount(); }); }
  };
  try {
    await visit(async () => {
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      expect(toggle().textContent).toContain('1 aktiv');
      await act(async () => { toggle().click(); });
    });
    await visit(async () => {
      expect(toggle().getAttribute('aria-expanded')).toBe('true');
      await act(async () => { toggle().click(); });
    });
    await visit(async () => { expect(toggle().getAttribute('aria-expanded')).toBe('false'); });
  } finally { host.remove(); }
});

it('filters real running sessions by agent and opens the selected exact run', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onOpenSession = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const other: Session = { ...session, id: 'other-run', agentId: 'other-agent', output: 'edit dashboard.tsx', startedAt: '2026-01-01T12:31:00.000Z' };
  const snapshot = { ...base, sessions: [session, other], agents: [...base.agents, { ...base.agents[0]!, id: 'other-agent', name: 'Claude' }] } as ProjectSnapshot;
  try {
    await act(async () => { root.render(<BoardSessionDock startOpen snapshot={snapshot} onOpenSession={onOpenSession} />); });
    expect(host.querySelectorAll('.board-session-agent')).toHaveLength(2);
    expect(host.querySelector('.board-session-detail pre')?.textContent).toContain('edit dashboard.tsx');
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('.board-session-agent')[1]!.click(); });
    expect(host.querySelector('.board-session-detail pre')?.textContent).toContain('Noch keine Ausgabe');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-detail button')!.click(); });
    expect(onOpenSession).toHaveBeenLastCalledWith('card', 'run');
    const membership = [...host.querySelectorAll<HTMLButtonElement>('.board-session-scope button')];
    expect(membership[1]?.disabled).toBe(true);
    expect(membership[2]?.disabled).toBe(true);
    expect(host.textContent).toContain('Mitgliedszuordnung fehlt');
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Agent filtern"]')!;
    await act(async () => { select.value = 'agent'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelectorAll('.board-session-agent')).toHaveLength(1);
    expect(host.querySelector('.board-session-detail pre')?.textContent).toContain('Noch keine Ausgabe');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-detail button')!.click(); });
    expect(onOpenSession).toHaveBeenLastCalledWith('card', 'run');
    expect(host.textContent).not.toContain('70%');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('quotes the latest observed output without treating an event payload as progress', () => {
  expect(observedSessionActivity('\u001b[32m> npm test\u001b[0m\r\n')).toBe('> npm test');
  expect(observedSessionActivity('{"type":"item.updated","private":"data"}\n')).toBeNull();
  expect(observedSessionActivity('  \r\n')).toBeNull();
});

it('applies terminal backspaces in saved output and the observed activity quote', () => {
  const output = 'Working\b\b\b\b\b\b\bDone\r\n\tNext\b!';
  expect(readableSessionOutput(output)).toBe('Done\n\tNex!');
  expect(observedSessionActivity(output)).toBe('Nex!');
  expect(readableSessionOutput('First\n\bSecond')).toBe('First\nSecond');
});

it('shows the selected run when a card has multiple saved sessions', () => {
  const historical = { ...session, id: 'older', state: 'exited' as const, startedAt: '2025-12-31T10:00:00.000Z', endedAt: '2025-12-31T10:01:00.000Z', worktreePath: 'C:\\sample\\older-run' };
  const snapshot = { ...base, sessions: [{ ...session, worktreePath: 'C:\\sample\\current-run' }, historical], queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
  const html = renderToStaticMarkup(<CardPanel card={snapshot.cards[0]!} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onOpenCard={() => undefined} focusSession focusSessionId="older" />);
  expect(html).toContain('Sitzung auswählen');
  expect(html).toContain('older-run');
  expect(html).not.toContain('current-run');
  const rendered = document.createElement('div');
  rendered.innerHTML = html;
  expect([...rendered.querySelectorAll('button')].find((button) => button.textContent?.includes('Agent starten'))?.disabled).toBe(true);
  expect(rendered.querySelector('.resume-controls')).toBeNull();
});

it('does not offer an unverified running Codex session a live message field', () => {
  const snapshot = { ...base, sessions: [session], queue: { projectId: 'p', state: 'off', templateWorkflowId: null,
    activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
  const html = renderToStaticMarkup(<CardPanel card={base.cards[0]!} snapshot={snapshot}
    mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onOpenCard={() => undefined} />);
  expect(html).toContain('Die Eingabeart dieses Codex-Laufs ist noch nicht bestätigt');
  expect(html).not.toContain('Nachricht an Agent');
  expect(html).toContain('Stoppen');
});
