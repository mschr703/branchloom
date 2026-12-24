// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import type { TeamTopicFocus } from '../../src/renderer/components/TeamProjectDiscussion';

const ref = { cardId: 'target', runId: '1c5a5032-8008-4ed1-96ae-5f03a61ac84f', token: 1 };
const focus = { ...ref, intent: 'revise' as const, draft: 'Use UTC' };

function setup(role: 'owner' | 'editor' = 'owner', mayPropose = true) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scope = { projectId: 'project', workspaceId: 'team', memberId: 'member' };
  const time = new Date().toISOString();
  const member = { id: scope.memberId, role, revokedAt: null as string | null, workspaceId: scope.workspaceId };
  const project = { id: scope.projectId, canManageTask: true, canStartAgent: true,
    canAcceptPlan: true, canEditDraft: true, canProposePlan: mayPropose, archived: false };
  const card = { id: 'target', title: 'Calendar', revision: 3, columnId: 'todo', assigneeMemberId: 'worker',
    planningArea: 'Dates', nextStep: 'Check the format', completedAt: null, memberRun: null };
  const active = (runId: string) => ({ ...card, memberRun: { runId, actorId: 'worker', actorName: 'Ada',
    updatedAt: time, state: 'running', stopRequestedAt: null }, supplement: { runId, state: 'available' } });
  const board = { projectPauseState: 'active', queueState: 'off', cards: [card], columns: [], recentMemberRuns: [], observedAt: time };
  const profile = { ...scope, agentId: 'local', profiles: [{ id: 'local', name: 'Lou', kind: 'codex' }], attempts: 0, limit: 5, revision: 1 };
  const event = { projectId: scope.projectId, cardId: card.id, runId: ref.runId, actorName: 'Ada',
    occurredAt: time, kind: 'succeeded', sequence: 10, actorId: 'worker' };
  const history = { events: [event], hasMore: false, observedAt: time };
  const api = {
    teamWorkspace: vi.fn(async () => ({ member: { ...member }, projects: [{ ...project }] })),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamCardRunEvents: vi.fn().mockResolvedValue(history),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'team', repliesSupported: false, initiative: 'balanced' })),
    listTeamProjectMessages: vi.fn(async () => []),
    pendingTeamProjectMessages: vi.fn(async () => []),
    listTeamManagerReplies: vi.fn(async () => []),
    listTeamTopicMutes: vi.fn(async () => []),
    teamRunSupplement: vi.fn().mockRejectedValue(Error('not available')),
    supportsDeviceManager: () => true,
    deviceManagerSettings: vi.fn(async () => profile),
    postTeamProjectMessage: vi.fn(), previewDeviceManager: vi.fn(), startDeviceManager: vi.fn(),
    proposeTeamCardPlanning: vi.fn(async () => ({ request: { id: 'plan', cardId: 'target', sourceMessageId: null, sourceManagerReplyId: null } })),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onPrivateChange = vi.fn();
  const render = (topic: TeamTopicFocus, visible = true) => act(async () => {
    root.render(<TeamProjectChatPane remoteWorkspaceId="team" projectId="project" expectedMemberId="member" active={visible}
      onPrivateChange={onPrivateChange} focusTopic={topic} />);
  });
  const text = (selector = '#team-discussion-body') => host.querySelector<HTMLTextAreaElement>(selector)?.value;
  const click = (match: string) => act(async () => {
    const button = [...host.querySelectorAll('button')].find(row => row.textContent?.trim() === match);
    expect(button?.disabled).toBe(false);
    button!.click();
  });
  const idle = () => {
    expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
    expect(api.startDeviceManager).not.toHaveBeenCalled();
    expect(api.previewDeviceManager).not.toHaveBeenCalled();
    expect(api.proposeTeamCardPlanning).not.toHaveBeenCalled();
    expect(api.teamRunSupplement.mock.calls.some(([value]) => value.action !== 'status')).toBe(false);
  };
  onTestFinished(async () => {
    await act(async () => root.unmount()); host.remove();
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  return { render, text, click, idle, host, api, active, board, member, history, event, onPrivateChange };
}

it('opens an exact run question privately, without previewing or copying it to the team on return', async () => {
  const ui = setup();
  await ui.render({ ...ref, draft: 'Existing public draft' });
  await ui.render({ ...ref, intent: 'why', token: 2 });
  expect(ui.onPrivateChange).toHaveBeenLastCalledWith(true);
  expect(ui.text('.manager-in-chat textarea')).toContain('Ergebnis');
  expect(ui.text('.manager-in-chat textarea')).not.toContain(ref.runId);
  expect(ui.host.querySelector('.manager-source-line')?.textContent).toContain(ref.runId);
  expect(ui.text('.manager-in-chat textarea')).not.toContain('Existing public draft');
  expect(ui.text()).toBeUndefined();
  await ui.click('Zum Teamchat');
  expect(ui.text()).toBe('Existing public draft');
  ui.idle();
});

it('does not trust another run as a source for the private question', async () => {
  const ui = setup();
  ui.api.teamCardRunEvents.mockResolvedValue({ ...ui.history, events: [{ ...ui.event, runId: 'different' }] });
  await ui.render({ ...ref, intent: 'why' });
  expect(ui.text('.manager-in-chat textarea')).toBeUndefined();
  expect(ui.host.querySelector('.manager-in-chat [role=alert]')).toBeTruthy();
  ui.idle();
});

it('keeps unavailable private questions out of existing team drafts, including on return', async () => {
  const ui = setup('editor', false);
  await ui.render({ cardId: null, token: 1, draft: 'General draft' });
  await ui.render({ ...ref, token: 2, draft: 'Earlier draft' });
  expect(ui.text()).toBe('Earlier draft');
  const next = { ...ref, token: 3, intent: 'why' as const, draft: 'Private question?' };
  await ui.render(next);
  expect(ui.text()).toBeUndefined();
  expect(ui.host.querySelector('.manager-in-chat [role=alert]')?.textContent).toContain('privat');
  expect(ui.host.textContent).not.toContain(next.draft);
  await ui.click('Zum Teamchat');
  expect(ui.text()).toBe('Earlier draft');
  await ui.render(next, false);
  await ui.render(next);
  expect(ui.text()).toBe('Earlier draft');
  expect(ui.host.querySelector('.team-discussion-pending')).toBeNull();
  await ui.render({ cardId: null, token: 4 });
  expect(ui.text()).toBe('General draft');
  ui.idle();
});

it('binds a full 600-character private question to a separate run ID for preview and consent', async () => {
  const ui = setup();
  const draft = 'Warum '.repeat(99) + 'jetzt?';
  const request = { workspaceId: 'team', projectId: 'project', memberId: 'member', runId: ref.runId,
    focus: { cardId: ref.cardId, revision: 3 }, question: draft };
  const profile = await ui.api.deviceManagerSettings();
  ui.api.previewDeviceManager.mockResolvedValue({ ...profile, ...request, approval: 'approval', focusSources: [request.focus],
    cards: [{ number: 1, title: 'Calendar', column: 'Planung', activity: 'Erfolg gemeldet', linked: false }] });
  ui.api.startDeviceManager.mockResolvedValue({ ...profile, runId: ref.runId, references: [ref.cardId],
    proposals: [], answer: 'Die genaue Ursache ist offen.' });
  await ui.render({ ...ref, intent: 'why', draft });
  expect(ui.text('.manager-in-chat textarea')).toHaveLength(600);
  expect(ui.text()).toBeUndefined();
  await ui.click('Vorschau ansehen');
  expect(ui.api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith(request);
  expect(ui.host.querySelector('.device-manager-preview')?.textContent).toContain('Erfolg gemeldet');
  await ui.click('An den Agenten senden');
  expect(ui.api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...request, approval: 'approval', confirmed: true });
  expect(ui.host.querySelector('.device-manager-answer')?.textContent).toContain('Die genaue Ursache ist offen.');
  expect(ui.api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it.each(['profile', 'switched', 'long'] as const)('fails privately if a run question cannot be prepared (%s)', async mode => {
  const ui = setup();
  if (mode === 'profile') ui.api.deviceManagerSettings.mockRejectedValue(Error('unavailable'));
  if (mode === 'switched') ui.api.teamBoard.mockResolvedValue({ ...ui.board, cards: [ui.active('replacement')] });
  await ui.render({ ...ref, intent: 'why', draft: mode === 'long' ? 'a'.repeat(601) : 'Private question?' });
  expect(ui.text()).toBeUndefined();
  expect(ui.host.querySelector('.manager-in-chat [role=alert]')).toBeTruthy();
  await ui.click('Zum Teamchat');
  expect(ui.text()).toBe('');
  ui.idle();
});

it('rejects a preview that omits the private run binding', async () => {
  const ui = setup();
  const draft = 'Warum fehlt der Beleg?';
  const focus = { cardId: ref.cardId, revision: 3 };
  ui.api.previewDeviceManager.mockResolvedValue({ ...await ui.api.deviceManagerSettings(), question: draft,
    approval: 'wrong', focus, focusSources: [focus],
    cards: [{ number: 1, title: 'Calendar', column: 'Planung', activity: 'Fehler gemeldet', linked: false }] });
  await ui.render({ ...ref, intent: 'why', draft });
  await ui.click('Vorschau ansehen');
  expect(ui.host.querySelector('.device-manager-preview')).toBeNull();
  expect(ui.text()).toBeUndefined();
  expect(ui.api.startDeviceManager).not.toHaveBeenCalled();
  expect(ui.api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('offers a manual supplement only on the exact live run and rechecks the recipient after preview', async () => {
  const ui = setup();
  ui.api.teamBoard.mockResolvedValue({ ...ui.board, cards: [ui.active(ref.runId)] });
  await ui.render(focus);
  expect(ui.text('.team-run-supplement.manual textarea')).toBe('Use UTC');
  expect(ui.host.querySelector('.team-chat-planning-draft')).toBeNull();
  await ui.click('Änderung prüfen');
  expect(ui.host.querySelector('.team-run-supplement.manual')?.textContent).toContain('Use UTC');
  ui.idle();
  ui.api.teamBoard.mockResolvedValue({ ...ui.board, cards: [ui.active('replacement')] });
  await ui.click('Bitte an Mitglied senden');
  expect(ui.host.querySelector('.team-run-supplement.manual [role=alert]')).toBeTruthy();
  ui.idle();
});

it('keeps long input intact and refuses a direct supplement above its own limit', async () => {
  const ui = setup();
  ui.api.teamBoard.mockResolvedValue({ ...ui.board, cards: [ui.active(ref.runId)] });
  await ui.render({ ...focus, draft: 'a'.repeat(600) });
  expect(ui.text('.team-run-supplement.manual textarea')).toHaveLength(600);
  expect(ui.host.querySelector<HTMLButtonElement>('.team-run-supplement.manual .secondary-button')?.disabled).toBe(true);
  ui.idle();
});

it('takes a note from the preview of a card as an unsent draft, up to the length of a message', async () => {
  const ui = setup(), note = 'Rückmeldung zur Vorschau dieser Karte:\n' + 'a'.repeat(1_900);
  await ui.render({ cardId: 'target', token: 1, draft: note });
  expect(ui.text()).toBe(note);
  await ui.render({ cardId: 'target', token: 2, draft: 'a'.repeat(2_001) });
  expect(ui.text()).toBe(note);
  await ui.render({ ...focus, token: 3, draft: 'a'.repeat(601) });
  expect(ui.host.querySelector('.team-chat-planning-draft')).toBeNull();
  ui.idle();
});

it('keeps a proposed change on the original card when another run has already taken over', async () => {
  const ui = setup();
  ui.api.teamBoard.mockResolvedValue({ ...ui.board, cards: [ui.active('different')] });
  await ui.render(focus);
  expect(ui.host.querySelector('.team-run-supplement.manual')).toBeNull();
  expect(ui.text('.team-chat-planning-draft input[maxlength="240"]')).toBe('Use UTC');
  expect(ui.text('.team-chat-planning-draft textarea')).toContain(ref.runId);
  expect(ui.text()).toBe('');
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(ui.text('.team-chat-planning-draft textarea')).toContain(ref.runId);
  ui.idle();
  await ui.click('Zur Prüfung einreichen');
  expect(ui.api.proposeTeamCardPlanning).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    projectId: 'project', cardId: 'target', expectedMemberId: 'member', workspaceId: 'team', baseRevision: 3,
    nextStep: 'Use UTC', sourceMessageId: null, sourceManagerReplyId: null,
  }));
  expect(ui.api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('withdraws unsent text when the authenticated member loses access', async () => {
  const ui = setup('editor', false);
  await ui.render(focus);
  expect(ui.text()).toContain('Use UTC');
  ui.member.revokedAt = new Date().toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(ui.text()).toBeUndefined();
  expect(ui.host.textContent).not.toContain('Use UTC');
  ui.idle();
});

it('rejects a reader switch during a focused board read before staging any draft', async () => {
  const ui = setup('editor', false);
  ui.api.teamBoard.mockImplementationOnce(async () => {
    ui.member.id = 'other';
    return ui.board;
  });
  await ui.render(focus);
  expect(ui.text()).toBeUndefined();
  expect(ui.host.textContent).not.toContain('Use UTC');
  expect(ui.api.listTeamProjectMessages).not.toHaveBeenCalled();
  ui.idle();
});
