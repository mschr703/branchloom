// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';
import { ManagerFollowups } from '../../src/renderer/components/ManagerFollowups';
import { taskLabels } from '../../src/renderer/components/review-task-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { FollowupRequest } from '../../src/shared/manager-followup';
import type { ManagerReviewTaskRequest } from '../../src/shared/manager-review-task';

async function open(language: LanguagePreference = 'de', mode = 'normal') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scope = { projectId: 'project', workspaceId: 'team', memberId: 'owner' };
  const settings = { ...scope, agentId: 'Lou', profiles: [], attempts: 5, limit: 5, revision: 1 };
  const source = { cardId: 'shop', runId: 'review-run', sequence: 42, revision: 7, grouped: false, occurredAt: new Date().toISOString() };
  const board: CollaborativeTeamBoard = { projectName: 'Sample', observedAt: source.occurredAt, truncated: false,
    queueState: 'off', projectPauseState: 'active', supportsReviewTasks: mode !== 'legacy',
    columns: [{ id: 'auto', name: 'Auto', startsAgent: true }, { id: 'todo', name: 'To Do', startsAgent: false },
      { id: 'review', name: 'Review', startsAgent: false }, { id: 'done', name: 'Done', startsAgent: false }],
    cards: [{ id: source.cardId, title: 'Shop', columnId: 'review', revision: 7, memberRun: null, plannedDueDate: null,
      completedAt: null, runningSince: null, assigneeMemberId: null, priority: 'none' }], recentMemberRuns: [] };
  const member: TeamProjectMember = { id: 'alice', displayName: 'Alice', role: 'developer', roleRevision: 3, profileRevision: 1,
    projectAccess: 'edit', canManageTask: false, canEditDraft: true, canStartAgent: false };
  const members: TeamProjectMember[] = [member, { ...member, id: 'bob', displayName: 'Bob', projectAccess: 'read' }];
  const question = 'Ist der Fokus sichtbar?';
  const recheck = { taskId: 'review-card', title: 'Tastatur prüfen', sourceRunId: source.runId,
    role: 'design', expiresAt: Date.now() + 600_000, approval: 'only-this-card' };
  if (mode === 'recheck') board.cards.push({ ...board.cards[0]!, id: recheck.taskId, title: recheck.title,
    columnId: 'todo', assigneeMemberId: member.id, reviewSource: source });
  const inspect = vi.fn(async (cmd: FollowupRequest) => cmd.action === 'stop' ? null : {
    ...scope, viewId: cmd.viewId, managerId: 'Lou', managerRevision: 1, attempts: 5, limit: 5, automaticAttempts: 1, offers: [],
    ...(mode === 'recheck' && { attempts: 1, recheck, approval: 'general',
      delegation: { used: 1, revision: 1, recent: [], policy: { roles: ['design'], actions: ['handoff'], repeats: 1, seconds: 30, calls: 2 } } }),
    profiles: [{ name: 'Private profile', kind: 'codex', role: 'design', model: null, criteria: ['Private criterion'] }],
    opinions: [{ ...source, title: 'Shop', question, observation: 'Private observation', focus: 'keyboard', role: 'design',
      trigger: 'title', finishedAt: source.occurredAt, automatic: true }] });
  const task = vi.fn(async (cmd: ManagerReviewTaskRequest) => {
    if (cmd.action === 'prepare') return { action: 'preview', approval: 'local', mutationId: 'once', source,
      fields: mode === 'altered' ? { ...cmd.fields, nextStep: question } : cmd.fields };
    if (cmd.action === 'create' && ['disconnect', 'absent'].includes(mode)) throw Error('Sensitive service error');
    if (cmd.action === 'create' && mode === 'expired') throw Error('REVIEW_TASK_NOT_SENT');
    if (cmd.action === 'status' && mode === 'absent') return null;
    return { action: 'created', mutationId: 'once', projectId: 'project', cardId: 'review-card', revision: 2, source };
  });
  const onOpenCard = vi.fn(), onOpenRun = vi.fn(), onPrivateAnswers = vi.fn(), onBusy = vi.fn(), onBudget = vi.fn();
  const post = vi.fn(), start = vi.fn(), ordinary = vi.fn();
  vi.stubGlobal('studio', { deviceManagerFollowup: inspect, managerReviewTask: task, postTeamProjectMessage: post,
    startTeamMemberAgent: start, createTeamCard: ordinary });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
    expect(post).not.toHaveBeenCalled(); expect(start).not.toHaveBeenCalled(); expect(ordinary).not.toHaveBeenCalled();
  });
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ManagerFollowups settings={settings} board={board} members={members} onOpenRun={onOpenRun} onOpenCard={onOpenCard}
      onPrivateAnswers={onPrivateAnswers} onBusy={onBusy} onBudget={onBudget} />
  </UiLanguageContext.Provider>));
  const t = taskLabels(language);
  const button = (key: Parameters<typeof t>[0]) => [...host.querySelectorAll('button')]
    .find(el => el.textContent?.trim().startsWith(t(key)))!;
  const click = (key: Parameters<typeof t>[0]) => act(async () => button(key).click());
  const change = (el: HTMLSelectElement | HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const prepare = async () => {
    await click('draft');
    const [person, column, priority] = host.querySelectorAll('select');
    expect(person!.options).toHaveLength(2);
    expect(column!.options).toHaveLength(2);
    expect(person!.value).toBe('');
    expect(column!.selectedOptions[0]!.textContent).toBe('To Do');
    const body = host.querySelector('textarea')!;
    expect(body.value).toBe('');
    expect(button('preview').disabled).toBe(true);
    await click('copy');
    expect(body.value).toBe(question);
    await change(body, 'Bei Tab den Fokus prüfen');
    await change(priority!, 'high');
    await change(person!, person!.options[1]!.value);
    await change(host.querySelector<HTMLInputElement>('input[type=date]')!, '2031-02-20');
    expect(task).not.toHaveBeenCalled();
    await click('preview');
  };
  await render();
  await act(async () => host.querySelector('button')!.click());
  return { host, task, inspect, t, prepare, click, button, onOpenCard, onOpenRun, board, member, render, onPrivateAnswers, question };
}

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('previews only the chosen public team review task and confirms separately in %s', async language => {
  const ui = await open(language);
  await ui.prepare();
  expect(ui.task).toHaveBeenCalledOnce();
  expect(ui.task.mock.calls[0]![0]).toMatchObject({ action: 'prepare', runId: 'review-run', fields: {
    assigneeMemberId: 'alice', columnId: 'todo', priority: 'high', nextStep: 'Bei Tab den Fokus prüfen', plannedDueDate: '2031-02-20' } });
  const preview = ui.host.querySelector('.manager-review-task')!;
  expect(preview.textContent).toContain(ui.t('audience'));
  expect(preview.textContent).toContain('review-run');
  expect(preview.textContent).toContain('#42');
  expect(preview.textContent).not.toMatch(/Private|Ist der Fokus sichtbar/);
  expect(ui.task).toHaveBeenCalledOnce();
  await ui.click('edit');
  expect(ui.host.querySelector('textarea')!.value).toBe('Bei Tab den Fokus prüfen');
  await ui.click('preview');
  const confirm = ui.button('confirm');
  await act(async () => { confirm.click(); confirm.click(); });
  expect(ui.task.mock.calls.map(([cmd]) => cmd.action)).toEqual(['prepare', 'prepare', 'create']);
  expect(ui.task.mock.calls[2]![0]).toEqual({ workspaceId: 'team', projectId: 'project', memberId: 'owner', viewId: expect.any(String),
    action: 'create', approval: 'local', confirmed: true });
  expect(JSON.stringify(ui.task.mock.calls)).not.toMatch(/Private|Ist der Fokus sichtbar/);
  expect(ui.host.textContent).toContain(ui.t('created'));
  expect(ui.onOpenCard).not.toHaveBeenCalled();
  await ui.click('open');
  expect(ui.onOpenCard).toHaveBeenCalledExactlyOnceWith('review-card');
  expect(ui.inspect).toHaveBeenCalledOnce();
});

it('prepares an editable, evidence-specific correction and only submits the confirmed fields', async () => {
  const ui = await open();
  await ui.click('correction');
  const text = ui.host.querySelector<HTMLTextAreaElement>('textarea')!;
  expect(text.value).toContain('Tab-Reihenfolge');
  expect(text.value).not.toContain(ui.question);
  expect(ui.button('preview').disabled).toBe(true);
  const select = ui.host.querySelector('select')!;
  await act(async () => { select.value = select.options[1]!.value; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await ui.click('preview');
  expect(ui.task.mock.calls[0]![0]).toMatchObject({ action: 'prepare', fields: { assigneeMemberId: 'alice',
    title: 'Nachbesserung · Tastatur und Fokus · Shop', nextStep: text.value } });
  expect(ui.task).toHaveBeenCalledOnce();
  await ui.click('confirm');
  expect(ui.host.textContent).toContain('Teamkarte angelegt · Alice');
  expect(ui.host.textContent).toContain(ui.t('recheckHint'));
  expect(ui.inspect.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect']);
  expect(ui.task.mock.calls.map(([cmd]) => cmd.action)).toEqual(['prepare', 'create']);
});

it('offers one scoped second opinion and never silently enables the general handoff window', async () => {
  const ui = await open('de', 'recheck');
  const arm = [...ui.host.querySelectorAll('button')].find(button => button.textContent === 'Nur diese Nachbesserung erneut besprechen');
  expect(ui.inspect).toHaveBeenCalledOnce();
  expect(arm?.parentElement?.textContent).toContain('Tastatur prüfen · Private profile · 1 Aufruf · 30 s');
  await act(async () => arm!.click());
  expect(ui.inspect).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'arm', attempts: 1, role: 'design',
    taskId: 'review-card', confirmed: true, approval: 'only-this-card' }));
  expect(ui.task).not.toHaveBeenCalled();
});

it('retains the chosen check and recipient when local approval expires before sending', async () => {
  const ui = await open('de', 'expired');
  await ui.prepare();
  await ui.click('confirm');
  expect(ui.host.textContent).toContain(ui.t('failed'));
  expect(ui.button('lookup')).toBeUndefined();
  expect(ui.button('preview').disabled).toBe(false);
  expect(ui.host.querySelector('textarea')?.value).toBe('Bei Tab den Fokus prüfen');
});

it.each(['disconnect', 'absent'])('only checks the receipt after %s without another write', async mode => {
  const ui = await open('de', mode);
  await ui.prepare();
  await ui.click('confirm');
  expect(ui.host.textContent).toContain(ui.t('uncertain'));
  expect(ui.host.textContent).not.toContain('Sensitive');
  expect(ui.button('confirm')).toBeUndefined();
  await ui.click('lookup');
  expect(ui.task.mock.calls.map(([cmd]) => cmd.action)).toEqual(['prepare', 'create', 'status']);
  expect(ui.host.textContent).toContain(ui.t(mode === 'absent' ? 'absent' : 'created'));
  expect(ui.button('confirm')).toBeUndefined();
  if (mode === 'absent') expect(ui.onOpenCard).not.toHaveBeenCalled();
});

it.each(['legacy', 'altered', 'person', 'autostart', 'hidden', 'source'])('blocks a stale preview after %s', async mode => {
  const ui = await open('en', mode);
  if (mode === 'legacy') {
    expect(ui.host.textContent).toContain(ui.t('legacy'));
    expect(ui.button('draft')).toBeUndefined();
  } else {
    await ui.prepare();
    if (mode === 'person') ui.member.roleRevision++;
    if (mode === 'autostart') ui.board.columns[1]!.startsAgent = true;
    if (mode === 'source') ui.board.cards[0]!.revision++;
    if (mode === 'hidden') await act(async () => { window.dispatchEvent(new Event('blur')); });
    await ui.render();
    expect(ui.button('confirm')?.disabled ?? true).toBe(true);
    if (mode === 'source' || mode === 'hidden') expect(ui.host.textContent).not.toContain('Private observation');
  }
  expect(ui.task.mock.calls.some(([cmd]) => cmd.action === 'create')).toBe(false);
});

it('keeps a visible private answer across approval timeout and asks before closing without saving it', async () => {
  vi.useFakeTimers();
  const ui = await open();
  await act(async () => vi.advanceTimersByTimeAsync(60_100));
  expect(ui.host.textContent).toContain(ui.question);
  expect(ui.inspect.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'inspect']);
  await ui.prepare();
  await act(async () => vi.advanceTimersByTimeAsync(60_100));
  expect(ui.button('confirm')).toBeDefined();
  expect(ui.host.querySelector<HTMLButtonElement>('article .text-button')!.disabled).toBe(true);
  await act(async () => ui.host.querySelector('button')!.click());
  expect(ui.host.textContent).toContain(ui.t('leave'));
  expect(ui.host.textContent).toContain(ui.question);
  await ui.click('close');
  expect(ui.host.textContent).not.toContain(ui.question);
  expect(ui.onPrivateAnswers).toHaveBeenLastCalledWith(false);
});

it.each(['preview', 'uncertain', 'revoked'] as const)(
  'conceals a suspended task and never reuses a write approval or a specialist call (%s)', async mode => {
    const ui = await open('de', mode === 'uncertain' ? 'disconnect' : 'normal');
    await ui.prepare();
    if (mode === 'uncertain') await ui.click('confirm');
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    expect(ui.host.textContent).not.toContain('Private observation');
    expect(ui.host.textContent).not.toContain(ui.question);
    expect(ui.host.textContent).not.toContain('Bei Tab den Fokus prüfen');
    expect(ui.host.querySelector('textarea')).toBeNull();
    expect(ui.button('confirm')).toBeUndefined();
    expect(ui.onPrivateAnswers).toHaveBeenLastCalledWith(true);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(ui.inspect.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'suspend']);
    if (mode === 'revoked') ui.inspect.mockRejectedValueOnce(Error('Access denied'));
    await ui.click('resume');
    expect(ui.button('confirm')).toBeUndefined();
    if (mode === 'revoked') {
      expect(ui.host.textContent).not.toContain(ui.question);
      expect(ui.host.querySelector('textarea')).toBeNull();
      expect(ui.onPrivateAnswers).toHaveBeenLastCalledWith(false);
    } else if (mode === 'uncertain') {
      await ui.click('lookup');
      expect(ui.task.mock.calls.map(([cmd]) => cmd.action)).toEqual(['prepare', 'create', 'status']);
      expect(ui.host.textContent).toContain(ui.t('created'));
    } else {
      expect(ui.host.querySelector('textarea')?.value).toBe('Bei Tab den Fokus prüfen');
      expect(ui.host.querySelector('select')?.selectedOptions[0]?.textContent).toContain('Alice');
      expect(ui.task.mock.calls.map(([cmd]) => cmd.action)).toEqual(['prepare']);
      await ui.click('preview');
      expect(ui.button('confirm')).toBeDefined();
    }
    expect(ui.inspect.mock.calls.every(([cmd]) => ['inspect', 'suspend', 'stop'].includes(cmd.action))).toBe(true);
  });
