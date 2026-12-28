// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamCoordinationSnapshot, TeamCoordinationTarget } from '../../src/shared/team-coordination';
import type { ProjectSnapshot } from '../../src/shared/types';
import { App } from '../../src/renderer/App';
import { MemoryView } from '../../src/renderer/components/MemoryView';
import { TeamMemoryView } from '../../src/renderer/components/TeamMemoryView';

// App also imports xterm, whose canvas renderer is unavailable in jsdom.
vi.mock('../../src/renderer/components/SessionTerminal', () => ({ SessionTerminal: () => null }));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({
  RemoteTeamBoardView: ({ projectId, focusCardId }: { projectId: string; focusCardId?: string }) =>
    <div data-testid="member-board" data-project={projectId} data-card={focusCardId} />,
}));

const scope = { workspaceId: 'ws', projectId: 'shared' };
const ownerScope = { ...scope, expectedMemberId: 'owner' };
const stamp = '2026-04-04T10:00:00Z';
const card = (id: string, title: string, coordination?: { id: string; openQuestions: number }) => ({
  id, title, coordination, columnId: 'todo', priority: 'none' as const, planningArea: null, nextStep: null,
  runningSince: null, revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null,
});
const quiet = { id: 'assets', openQuestions: 0 };
const open = { id: 'schema', openQuestions: 1 };
const icons = card('abcdef-icons', 'Symbole exportieren', quiet);
const api = card('123456-api', 'Format festlegen', open);
const board: CollaborativeTeamBoard = {
  projectName: 'Shared', observedAt: stamp, columns: [{ id: 'todo', name: 'Offen' }],
  queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false,
  cards: [card('000000-docs', 'Handbuch'), icons, card('fedcba-colors', 'Farben prüfen', quiet),
    api, card('654321-ui', 'Anzeige bauen', open)],
};
const agreement = 'Zeitangaben in UTC austauschen.';
const otherAgreement = 'Grafiken als SVG liefern.';

function details(target: TeamCoordinationTarget): TeamCoordinationSnapshot {
  const group = board.cards.find(item => item.id === target.cardId)?.coordination;
  return { ...target, canManage: true, group: group ? {
    id: group.id, revision: 1, stale: false, updatedAt: stamp,
    agreement: group.id === open.id ? agreement : otherAgreement,
    cards: board.cards.filter(item => item.coordination?.id === group.id)
      .map(({ id, title }) => ({ id, title, changed: false, active: true })),
    messages: group.openQuestions ? [{ id: 'q', cardId: '654321-ui', runId: 'run', createdAt: stamp,
      text: 'Welches Feld enthält die Uhrzeit?', kind: 'question', replyTo: null }] : [],
  } : null };
}

function setup(extra: Record<string, unknown> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const teamWorkspace = vi.fn(async () => ({
    member: { workspaceId: scope.workspaceId, id: 'owner', role: 'owner', revokedAt: null },
    projects: [{ id: scope.projectId, canAcceptPlan: true }, { id: 'next', canAcceptPlan: true }],
  }));
  const teamBoard = vi.fn(async (_input: typeof scope) => board);
  const teamCoordination = vi.fn(async (target: TeamCoordinationTarget) => details(target));
  const saveTeamCoordination = vi.fn();
  const onOpenCard = vi.fn();
  vi.stubGlobal('studio', { teamWorkspace, teamBoard, teamCoordination, saveTeamCoordination, ...extra });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const render = (node: ReactNode = <TeamMemoryView {...scope} onOpenCard={onOpenCard} />) =>
    act(async () => { root.render(node); });
  const click = (node: HTMLElement) => act(async () => { node.click(); });
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const list = () => [...host.querySelectorAll<HTMLButtonElement>('.team-memory-list button')];
  const input = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, render, click, input, button, list, teamWorkspace, teamBoard, teamCoordination, saveTeamCoordination, onOpenCard };
}

it('keeps shared decisions and question topics bound to the reader and respects start permission for rules', async () => {
  const teamDecisions = vi.fn(async () => ({ current: [{ id: 'decision', what: 'UTC', why: 'Zeitumstellung', cards: [{ id: api.id, title: api.title }], at: stamp, by: 'Mira' }],
    replaced: [], drafts: [{ what: 'Privater Vorschlag' }], topics: { questions: [{ id: 'q', topic: 'Format', question: 'Sekunden?', options: ['Ja', 'Nein'], decision: null }] } }));
  const teamAgentRules = vi.fn(async () => ({ revision: 3, rules: [{ body: 'Teamregel', enabled: true }] }));
  const projectDecisions = vi.fn(), f = setup({ teamDecisions, teamAgentRules, projectDecisions });
  f.teamBoard.mockResolvedValue({ ...board, supportsAgentContext: true });
  await f.render(<TeamMemoryView {...scope} withMap onOpenCard={f.onOpenCard} />);
  await f.click(f.host.querySelector('[data-area="facts"]')!);
  expect(teamDecisions).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: 'owner' });
  expect(teamAgentRules).not.toHaveBeenCalled();
  expect(projectDecisions).not.toHaveBeenCalled();
  expect(f.host.textContent).toContain('Zeitumstellung');
  expect(f.host.textContent).toContain('Sekunden?');
  expect(f.host.textContent).not.toContain('Privater Vorschlag');
  await f.click(f.button(api.title));
  expect(f.onOpenCard).toHaveBeenCalledWith(api.id);
  f.teamWorkspace.mockResolvedValue({ member: { workspaceId: scope.workspaceId, id: 'other', role: 'owner', revokedAt: null },
    projects: [{ id: scope.projectId, canAcceptPlan: true, canStartAgent: true }] } as Awaited<ReturnType<typeof f.teamWorkspace>>);
  await f.render(<TeamMemoryView {...scope} withMap expectedMemberId="other" />);
  await f.click(f.host.querySelector('[data-area="facts"]')!);
  expect(teamAgentRules).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'other' });
  expect(f.host.textContent).toContain('Teamregel');
  expect(f.host.textContent).toContain('#3');
  f.teamWorkspace.mockRejectedValue(Error('denied'));
  await f.render(<TeamMemoryView {...scope} withMap expectedMemberId="lost" />);
  expect(f.host.textContent).not.toMatch(/Teamregel|Zeitumstellung|Sekunden/);
});

it.each(['decisions', 'rules'])('drops the entire shared facts view if a simultaneous %s read loses access', async denied => {
  const f = setup({
    teamDecisions: async () => {
      if (denied === 'decisions') throw Error('HTTP 403');
      return { current: [{ id: 'd', by: 'Mira', what: 'Private decision', why: 'Private reason', cards: [], at: stamp }], replaced: [] };
    },
    teamAgentRules: async () => {
      if (denied === 'rules') throw Error('Team member changed.');
      return { revision: 1, rules: [{ enabled: true, body: 'Private rule' }] };
    },
    teamWorkspace: async () => ({ member: { workspaceId: scope.workspaceId, id: 'owner', role: 'owner', revokedAt: null },
      projects: [{ id: scope.projectId, canAcceptPlan: true, canStartAgent: true }] }),
  });
  f.teamBoard.mockResolvedValue({ ...board, supportsAgentContext: true });
  await f.render(<TeamMemoryView {...scope} withMap />);
  await f.click(f.host.querySelector('[data-area="facts"]')!);
  expect(f.host.querySelector('[role=alert]')).not.toBeNull();
  expect(f.host.textContent).not.toMatch(/Private rule|Private decision|Private reason/);
  expect(f.host.querySelector('.knowledge-atlas')).toBeNull();
});

it('distinguishes a temporary outage from lost team access and refuses ambiguous card links', async () => {
  const f = setup({
    teamDecisions: async () => ({ current: [{ id: 'd', by: 'Mira', what: 'Shared decision', why: 'Understood', cards: [{ id: 'abcdef', title: 'Unknown' }], at: stamp }], replaced: [] }),
    teamAgentRules: async () => { throw Error('HTTP 503'); },
    teamWorkspace: async () => ({ member: { workspaceId: scope.workspaceId, id: 'owner', role: 'owner', revokedAt: null },
      projects: [{ id: scope.projectId, canAcceptPlan: true, canStartAgent: true }] }),
  });
  f.teamBoard.mockResolvedValue({ ...board, supportsAgentContext: true, cards: [...board.cards, card('abcdef-count', 'Anzahl')] });
  await f.render(<TeamMemoryView {...scope} withMap onOpenCard={f.onOpenCard} />);
  await f.click(f.host.querySelector('[data-area="facts"]')!);
  expect(f.host.textContent).toContain('Shared decision');
  expect(f.host.querySelector('.knowledge-facts [role=status]')?.textContent).toContain('Quellen');
  expect(f.host.querySelector('.knowledge-fact dd button')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeNull();
});

it('opens an unlinked request by its run and records the explicit manual review separately from the answer', async () => {
  const report = { ...ownerScope, cardId: '000000-docs', runId: 'active-run', requestId: 'case-001',
    state: 'review', text: 'Markiere leere Felder rot', createdAt: stamp, releasedAt: stamp, fetchedAt: stamp,
    reply: { at: stamp, outcome: 'considered', text: 'Feldzustand berücksichtigt' }, evidence: 'e'.repeat(64) };
  const teamRunSupplement = vi.fn().mockResolvedValue(report);
  const { host, render, click, button, input, teamBoard, list } = setup({ teamRunSupplement });
  const snapshot = structuredClone(board);
  snapshot.cards[0]!.supplement = { runId: report.runId, state: 'review' };
  teamBoard.mockResolvedValue(snapshot);
  await render();
  expect(teamRunSupplement).not.toHaveBeenCalled();
  await click(list().find(item => item.textContent?.includes('Handbuch'))!);
  expect(teamRunSupplement).toHaveBeenCalledExactlyOnceWith({ ...ownerScope, cardId: report.cardId,
    runId: report.runId, action: 'status' });
  const panel = host.querySelector('.team-run-supplement')!;
  expect(panel.textContent).toContain('Feldzustand berücksichtigt');
  expect(panel.textContent).toContain('Prüfung offen');
  expect(button('Prüfung bestätigen').disabled).toBe(true);
  const note = 'Leeres Feld im Shop geprüft.';
  await input(panel.querySelector('input')!, note);
  teamRunSupplement.mockResolvedValueOnce({ ...report, state: 'approved', evidence: undefined, review: { at: stamp, accepted: true, note } });
  await click(button('Prüfung bestätigen'));
  expect(teamRunSupplement).toHaveBeenLastCalledWith({ ...ownerScope, action: 'review', evidence: report.evidence,
    cardId: report.cardId, runId: report.runId, requestId: report.requestId, accepted: true, confirmed: true, note });
  expect(panel.textContent).toContain('Manuell bestätigt');
});

it('reads one board index and opens and polls only the selected agreement, prioritising unanswered questions', async () => {
  vi.useFakeTimers();
  const { host, render, list, teamBoard, teamCoordination } = setup();
  await render();
  expect(teamBoard).toHaveBeenCalledExactlyOnceWith(ownerScope);
  expect(teamCoordination).toHaveBeenCalledExactlyOnceWith({ ...ownerScope, cardId: api.id });
  expect(list()).toHaveLength(board.cards.length);
  expect(list()[0]?.textContent).toContain('1 offene Frage');
  expect(list()[0]?.getAttribute('aria-current')).toBe('true');
  expect(host.querySelectorAll('.team-coordination')).toHaveLength(1);
  expect(host.querySelector('details')?.open).toBe(true);
  expect(host.querySelector('.team-coordination-agreement')?.textContent).toBe(agreement);
  expect(host.textContent).toContain('Welches Feld enthält die Uhrzeit?');
  expect(host.textContent).not.toContain(otherAgreement);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(teamBoard).toHaveBeenCalledTimes(1);
  expect(teamCoordination).toHaveBeenCalledTimes(2);
  expect(teamCoordination).toHaveBeenLastCalledWith({ ...ownerScope, cardId: api.id });
});

it('clears both question indicators as soon as the answer appears and drops the index when access is revoked', async () => {
  vi.useFakeTimers();
  const { host, render, list, teamBoard, teamCoordination } = setup();
  await render();
  expect(list().filter((row) => row.textContent?.includes('offene Frage'))).toHaveLength(2);
  const next = details({ ...scope, cardId: api.id });
  next.group!.messages.push({ id: 'a', cardId: api.id, runId: 'response', kind: 'answer', replyTo: 'q',
    text: 'Das Feld heißt timestamp.', createdAt: stamp });
  teamCoordination.mockResolvedValue(next);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(teamBoard).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('Das Feld heißt timestamp.');
  expect(host.textContent).not.toContain('offene Frage');
  expect(host.querySelector('.team-memory-reading h3')?.textContent).toBe(api.title);
  teamCoordination.mockRejectedValue(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(list()).toHaveLength(0);
  expect(host.textContent).not.toContain(agreement);
  expect(host.textContent).not.toContain(api.title);
});

it('does not repopulate the index when an earlier board poll resolves after a detail access denial', async () => {
  vi.useFakeTimers();
  const { host, render, list, teamBoard, teamCoordination } = setup();
  await render();
  let finish!: (value: CollaborativeTeamBoard) => void;
  teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(teamBoard).toHaveBeenCalledTimes(2);
  teamCoordination.mockRejectedValueOnce(new Error('Team action is not permitted for this project.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(list()).toHaveLength(0);
  const reads = teamCoordination.mock.calls.length;
  await act(async () => { finish(board); });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Projektzugang');
  expect(host.textContent).not.toContain(api.title);
  expect(host.textContent).not.toContain(agreement);
  expect(teamCoordination).toHaveBeenCalledTimes(reads);
});

it('keeps newer detail counts for all peers without losing the rest of a delayed index', async () => {
  vi.useFakeTimers();
  const { host, render, list, teamBoard, teamCoordination } = setup();
  await render();
  let finish!: (value: CollaborativeTeamBoard) => void;
  teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  const answered = details({ ...scope, cardId: api.id });
  answered.group!.messages.push({ id: 'a', cardId: api.id, runId: 'response', kind: 'answer', replyTo: 'q',
    text: 'timestamp', createdAt: stamp });
  teamCoordination.mockResolvedValue(answered);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(host.textContent).not.toContain('offene Frage');
  await act(async () => { finish({ ...board, cards: [...board.cards, card('new', 'Neue Aufgabe')] }); });
  expect(list()).toHaveLength(board.cards.length + 1);
  expect(host.textContent).toContain('Neue Aufgabe');
  expect(host.textContent).not.toContain('offene Frage');
  expect(host.textContent).toContain('timestamp');
  expect(teamBoard).toHaveBeenCalledTimes(2);
});

it('explains the next step for one unlinked card while leaving its board link available', async () => {
  const { host, render, click, button, teamBoard, teamCoordination, onOpenCard } = setup();
  const only = board.cards[0]!;
  teamBoard.mockResolvedValue({ ...board, cards: [only] });
  await render();
  expect(host.textContent).toContain('zweite Karte');
  expect(teamBoard).toHaveBeenCalledExactlyOnceWith(ownerScope);
  expect(teamCoordination).toHaveBeenCalledExactlyOnceWith({ ...ownerScope, cardId: only.id });
  await click(button('Zur Karte'));
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith(only.id);
});

it('keeps an active editor bound to its card while the refreshed board is truncated', async () => {
  vi.useFakeTimers();
  const { host, click, render, input, button, teamBoard } = setup();
  await render();
  await click(button('Absprache bearbeiten'));
  const editor = host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')!;
  await input(editor, 'Lokaler Zwischenstand');
  teamBoard.mockResolvedValue({ ...board, truncated: true, cards: [icons] });
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(teamBoard).toHaveBeenLastCalledWith({ ...ownerScope, focusCardId: api.id });
  expect(host.querySelector('.team-memory-reading h3')?.textContent).toBe(api.title);
  expect(host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe('Lokaler Zwischenstand');
  await click(button('Abbrechen'));
  expect(host.querySelector('.team-memory-reading h3')?.textContent).toBe(icons.title);
});

it('drops private agreement edits and the pinned card before loading a new member of the same project', async () => {
  const { host, render, input, click, button, list, teamWorkspace, teamBoard, saveTeamCoordination } = setup();
  await render();
  await click(list().find((row) => row.textContent?.includes(icons.title))!);
  await input(host.querySelector('[aria-label="Teamkarten durchsuchen"]')!, 'Private search');
  await click(button('Absprache bearbeiten'));
  await input(host.querySelector('.team-coordination-editor textarea')!, 'Private draft');
  expect(host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe('Private draft');
  teamWorkspace.mockResolvedValue({ member: { workspaceId: scope.workspaceId, id: 'replacement', role: 'owner', revokedAt: null },
    projects: [{ id: scope.projectId, canAcceptPlan: true }] });
  let finish!: (value: CollaborativeTeamBoard) => void;
  teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(host.querySelector('[aria-label="Team-Memory aktualisieren"]')!);
  expect(host.querySelector('.team-coordination-editor')).toBeNull();
  expect(host.textContent).not.toContain(icons.title);
  expect(teamBoard).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'replacement' });
  await act(async () => { finish(board); });
  expect(host.querySelector<HTMLInputElement>('[aria-label="Teamkarten durchsuchen"]')?.value).toBe('');
  expect(host.querySelector('.team-memory-reading h3')?.textContent).toBe(api.title);
  await click(button('Absprache bearbeiten'));
  expect(host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe(agreement);
  expect(saveTeamCoordination).not.toHaveBeenCalled();
});

it('retains an agreement during a brief outage and drops it on a denied workspace check without sending the card ID', async () => {
  const { host, render, input, click, button, teamWorkspace, teamBoard } = setup();
  const refresh = () => click(host.querySelector('[aria-label="Team-Memory aktualisieren"]')!);
  await render();
  await click(button('Absprache bearbeiten'));
  await input(host.querySelector('.team-coordination-editor textarea')!, 'Local change');
  teamWorkspace.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await refresh();
  expect(host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe('Local change');
  expect(host.textContent).toContain('Offline.');
  teamWorkspace.mockResolvedValueOnce({ member: { workspaceId: scope.workspaceId, id: 'owner', role: 'owner', revokedAt: null },
    projects: [] });
  await refresh();
  expect(host.querySelector('.team-coordination-editor')).toBeNull();
  expect(host.textContent).not.toContain(api.title);
  expect(host.textContent).toContain('Projektzugang');
  expect(teamBoard).toHaveBeenCalledOnce();
});

it('searches by title and short ID locally, then opens the chosen agreement and links to that exact card', async () => {
  const { host, render, input, click, button, list, teamBoard, teamCoordination, onOpenCard } = setup();
  await render();
  const search = host.querySelector<HTMLInputElement>('[aria-label="Teamkarten durchsuchen"]')!;
  await input(search, ' handBUCH ');
  expect(list()).toHaveLength(1);
  expect(list()[0]?.textContent).toContain('Handbuch');
  await input(search, '#ABCDEF');
  expect(list()).toHaveLength(1);
  expect(list()[0]?.textContent).toContain(icons.title);
  expect(teamCoordination).toHaveBeenCalledTimes(1);
  await click(list()[0]!);
  expect(teamBoard).toHaveBeenCalledTimes(1);
  expect(teamCoordination).toHaveBeenCalledTimes(2);
  expect(teamCoordination).toHaveBeenLastCalledWith({ ...ownerScope, cardId: icons.id });
  expect(host.querySelector('.team-coordination-agreement')?.textContent).toBe(otherAgreement);
  expect(host.textContent).not.toContain(agreement);
  await click(button('Zur Karte'));
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith(icons.id);
});

it('ignores a late board refresh and agreement response after switching projects within a workspace', async () => {
  const { host, render, click, teamBoard, teamCoordination } = setup();
  let resolveBoard!: (value: CollaborativeTeamBoard) => void;
  let resolveDetails!: (value: TeamCoordinationSnapshot) => void;
  teamCoordination.mockImplementationOnce(() => new Promise(resolve => { resolveDetails = resolve; }));
  await render();
  teamBoard.mockImplementationOnce(() => new Promise(resolve => { resolveBoard = resolve; }));
  await click(host.querySelector('[aria-label="Team-Memory aktualisieren"]')!);
  const next = { ...scope, projectId: 'next' };
  teamBoard.mockResolvedValue({ ...board, cards: board.cards.filter(item => item.coordination?.id === quiet.id) });
  await render(<TeamMemoryView {...next} />);
  expect(host.textContent).toContain(otherAgreement);
  await act(async () => {
    resolveBoard(board);
    resolveDetails(details({ ...scope, cardId: api.id }));
  });
  expect(host.textContent).toContain(otherAgreement);
  expect(host.textContent).not.toContain(api.title);
  expect(host.textContent).not.toContain(agreement);
  expect(teamBoard).toHaveBeenLastCalledWith({ ...next, expectedMemberId: 'owner' });
  expect(teamCoordination).toHaveBeenCalledTimes(2);
  expect(teamCoordination).toHaveBeenLastCalledWith({ ...next, expectedMemberId: 'owner', cardId: icons.id });
});

it('keeps unsaved local notes out of the team view and requests, and guards an unfinished team edit', async () => {
  const { host, render, input, click, button, list, teamBoard, teamCoordination, saveTeamCoordination } = setup();
  const projectId = scope.projectId;
  const snapshot: ProjectSnapshot = {
    project: { id: projectId, name: 'Shared', path: '/synthetic', createdAt: stamp },
    cards: [], agents: [], sessions: [], columns: [], workflows: [],
    notes: [{ id: 'note', projectId, title: 'Private Idee', body: 'Lokaler Inhalt', tags: ['privat'],
      links: [api.id], createdAt: stamp, updatedAt: stamp }],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null,
      pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] },
  };
  const mutate = vi.fn();
  await render(<MemoryView snapshot={snapshot} workspaceId={scope.workspaceId} openNote={{ id: 'note', token: 1 }} mutate={mutate} />);
  expect(host.textContent).toContain('Lokaler Inhalt');
  expect(teamBoard).not.toHaveBeenCalled();
  await click(host.querySelector('.memory-modebar button.secondary-button')!);
  await input(host.querySelector('.memory-body')!, 'Privater Entwurf');
  const notes = host.querySelector<HTMLButtonElement>('[data-area="notes"]')!;
  await click(host.querySelector('[data-area="team"]')!);
  expect(host.textContent).toContain(agreement);
  expect(host.textContent).not.toMatch(/Private Idee|Lokaler Inhalt|Privater Entwurf|#privat/);
  expect(host.querySelector('.memory-body, .memory-transfer, .memory-preview')).toBeNull();
  expect(teamBoard).toHaveBeenCalledExactlyOnceWith(ownerScope);
  expect(teamCoordination).toHaveBeenCalledExactlyOnceWith({ ...ownerScope, cardId: api.id });
  await click(button('Absprache bearbeiten'));
  const editor = host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')!;
  await input(editor, 'Technischer Entwurf');
  expect(list().find(item => item.textContent?.includes(icons.title))?.disabled).toBe(true);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await click(notes);
  expect(confirm).toHaveBeenCalledOnce();
  expect(host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe('Technischer Entwurf');
  await click(button('Abbrechen'));
  await click(notes);
  expect(host.querySelector<HTMLTextAreaElement>('.memory-body')?.value).toBe('Privater Entwurf');
  expect(mutate).not.toHaveBeenCalled();
  expect(saveTeamCoordination).not.toHaveBeenCalled();
});

it('opens shared Memory from a member-only sidebar and routes the selected card back to the same board', async () => {
  const { host, render, click, button, teamCoordination } = setup({
    projects: async () => [],
    teamWorkspace: async () => ({ member: { workspaceId: scope.workspaceId, id: 'guest', role: 'editor', revokedAt: null },
      projects: [{ id: scope.projectId, name: 'Shared' }] }),
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => undefined),
    hostedTeamProject: async () => null,
    teamProjectPresence: async () => [],
    setTeamProjectPresence: async () => [],
    teamConnections: async () => [{ workspaceId: scope.workspaceId, memberId: 'guest', role: 'editor' }],
    pendingTeamJoin: async () => null,
    ownedTeamWorkspaces: async () => [],
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  });
  await render(<App />);
  await click(host.querySelector('nav[aria-label="Gemeinsames Projekt"] button[aria-label="Memory"]')!);
  // It starts with the map of what the team shares and offers nothing of the private notes.
  expect([...host.querySelectorAll('.memory-areas button')].map(item => item.getAttribute('data-area'))).toEqual(['map', 'facts', 'agreements']);
  expect(host.querySelector('.memory-transfer')).toBeNull();
  expect([...host.querySelectorAll('.knowledge-atlas [role="option"]')].some(item => item.getAttribute('aria-label')?.includes(api.title))).toBe(true);
  expect(teamCoordination).not.toHaveBeenCalled();
  await click(host.querySelector('[data-area="agreements"]')!);
  expect(host.textContent).toContain(agreement);
  expect(teamCoordination).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'guest', cardId: api.id });
  await click(button('Zur Karte'));
  expect(host.querySelector<HTMLElement>('[data-testid="member-board"]')?.dataset)
    .toMatchObject({ project: scope.projectId, card: api.id });
});

it('finds only visible agreements and opened questions, answers and notes without loading each group', async () => {
  const members = board.cards.filter(card => card.coordination?.id === quiet.id);
  const group = { groupId: quiet.id, revision: 1, locked: false, stale: false, state: 'waiting',
    cardIds: members.map(card => card.id), expectedCards: Object.fromEntries(members.map(card => [card.id, card.revision])),
    expectedMessages: 0, agreement: otherAgreement, detail: 'Existing agreement',
    runs: members.map(card => ({ cardId: card.id, runId: null, state: 'waiting', at: null })) };
  const report = { ...scope, canManage: false, canAnalyze: false, truncated: false, proposals: [], groups: [group] };
  const manager = vi.fn().mockResolvedValue(report);
  const f = setup({ teamManagerCoordination: manager });
  const selected = details({ ...scope, cardId: api.id });
  selected.group!.messages.push(
    { id: 'a', cardId: api.id, runId: 'other', kind: 'answer', replyTo: 'q', text: 'Nutze timestamp', createdAt: stamp },
    { id: 'n', cardId: api.id, runId: 'other', kind: 'note', replyTo: null, text: 'Tagwechsel prüfen', createdAt: stamp });
  f.teamCoordination.mockResolvedValueOnce(selected);
  await f.render();
  const search = f.host.querySelector<HTMLInputElement>('.team-memory-layout input[type=search]')!;
  const hits = () => [...f.host.querySelectorAll('.team-memory-list section button')];
  await f.input(search, 'Uhrzeit');
  expect(hits()).toHaveLength(1);
  expect(hits()[0]?.textContent).toContain('Frage');
  expect(hits()[0]?.textContent).toContain('Anzeige bauen');
  await f.input(search, 'timestamp');
  expect(hits()[0]?.textContent).toContain('Antwort');
  await f.input(search, 'Tagwechsel');
  expect(hits()[0]?.textContent).toContain('Hinweis');
  await f.input(search, 'UTC');
  expect(hits()).toHaveLength(2);
  await f.input(search, '  SvG  ');
  expect(hits()).toHaveLength(2);
  expect(hits()[0]?.textContent).toContain('Absprache');
  expect(f.host.querySelector<HTMLElement>('.team-memory-reading')?.hidden).toBe(true);
  expect(f.teamBoard).toHaveBeenCalledOnce();
  expect(f.teamCoordination).toHaveBeenCalledOnce();
  expect(manager).toHaveBeenCalledOnce();
  await f.click(hits()[0] as HTMLElement);
  expect(f.teamCoordination).toHaveBeenLastCalledWith({ ...ownerScope, cardId: icons.id });
  expect(f.host.querySelector<HTMLElement>('.team-memory-reading')?.hidden).toBe(false);
  await f.input(search, 'Uhrzeit');
  expect(hits()).toHaveLength(0);
  expect(f.host.textContent).toContain('Keine passende Karte');
  await f.click(f.button('Filter zurücksetzen'));
  expect(hits()).toHaveLength(board.cards.length);
});

it('ignores mismatched groups and card revisions and never indexes a suggestion or private editor text', async () => {
  const cards = board.cards.filter(card => card.coordination?.id === quiet.id);
  const ids = cards.map(card => card.id);
  const group = { groupId: quiet.id, revision: 2, locked: false, stale: false, state: 'waiting', cardIds: ids,
    expectedCards: Object.fromEntries(ids.map(id => [id, 999])), expectedMessages: 0, agreement: 'Superseded review',
    detail: 'Older result', runs: ids.map(cardId => ({ cardId, runId: null, state: 'waiting', at: null })) };
  const proposal = { cardIds: ids, expectedCards: { [ids[0]!]: 1, [ids[1]!]: 1 },
    agreement: 'Only a proposal', reason: 'Potential match', source: 'evidence' };
  const f = setup({ teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, canManage: true, canAnalyze: false,
    truncated: false, proposals: [proposal], groups: [group, { ...group, groupId: 'foreign', agreement: 'Another project' }] }) });
  await f.render();
  await f.click(f.button('Absprache bearbeiten'));
  const editor = f.host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')!;
  await f.input(editor, 'Unpublished draft');
  for (const term of ['Unpublished draft', 'Superseded review', 'Another project', 'Only a proposal']) {
    await f.input(f.host.querySelector('.team-memory-layout input[type=search]')!, term);
    expect(f.host.querySelectorAll('.team-memory-list section button')).toHaveLength(0);
    expect(f.host.querySelector<HTMLElement>('.team-memory-reading')?.hidden).toBe(false);
    expect(editor.value).toBe('Unpublished draft');
  }
  expect(f.saveTeamCoordination).not.toHaveBeenCalled();
  expect(f.teamCoordination).toHaveBeenCalledOnce();
});

it('filters by open questions and existing follow-ups and preserves an unsaved review while filtering', async () => {
  const f = setup({ teamRunSupplement: vi.fn().mockResolvedValue({ ...ownerScope, cardId: icons.id, runId: 'run',
    requestId: 'request', state: 'review', createdAt: stamp, fetchedAt: stamp, text: 'Visible request', evidence: 'a'.repeat(64) }) });
  const index = structuredClone(board);
  index.cards[1]!.supplement = { runId: 'run', state: 'review' };
  index.cards[0]!.supplement = { runId: 'not-written', state: 'available' };
  f.teamBoard.mockResolvedValue(index);
  await f.render();
  const filter = (value: string) => act(async () => {
    const field = f.host.querySelector<HTMLSelectElement>('[aria-label="Teamkarten filtern"]')!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await filter('questions');
  expect(f.list()).toHaveLength(2);
  await filter('supplement');
  expect(f.list()).toHaveLength(1);
  await f.click(f.list()[0]!);
  const note = f.host.querySelector<HTMLInputElement>('.team-run-supplement input')!;
  await f.input(note, 'Local review in progress');
  await filter('questions');
  expect(f.list().every(row => row.disabled)).toBe(true);
  expect(f.host.querySelector<HTMLInputElement>('.team-run-supplement input')?.value).toBe('Local review in progress');
  expect(f.host.querySelector<HTMLElement>('.team-memory-reading')?.hidden).toBe(false);
  expect(f.button('Zur Karte').disabled).toBe(true);
  await f.input(note, '');
  expect(f.list().every(row => !row.disabled)).toBe(true);
  expect(f.host.querySelector<HTMLElement>('.team-memory-reading')?.hidden).toBe(true);
});
