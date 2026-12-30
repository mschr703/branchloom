// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { canCloseResults, canLeaveFeedback } from '../../src/renderer/trial-feedback-leave';
import { ProjectResultView } from '../../src/renderer/components/ProjectResultView';
import { CardCaptureCompare } from '../../src/renderer/components/ProjectResultCaptures';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import { reportedStudioPath } from '../../src/renderer/components/studio-path-offer';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';
import type { ProjectSnapshot } from '../../src/shared/types';

type Props = ComponentProps<typeof ProjectResultView>;

it('discovers Studio only on request, binds an existing path and a card, and keeps the site available', async () => {
  const choice = { id: 'window', file: 'Harbor.rbxlx' };
  const api = Object.assign(studio(), {
    extensionCatalog: vi.fn().mockResolvedValue([{ id: 'studio-models', enabled: true }]),
    resultModels: vi.fn(async (input: { studioId?: string | null }) => ({ models: [], rejected: 0,
      ...(input.studioId && { studio: { ...choice, objectPath: 'Workspace/Dock/Crane', cardId }, issue: 'missingPath' }) })),
    resultStudioTargets: vi.fn().mockResolvedValue([choice]),
    resultWebsiteFrame: vi.fn().mockResolvedValue({ kind: 'image', image: png, width: 1024, height: 768 }),
  });
  const { onOpenCard } = await mount(api);
  expect(api.resultStudioTargets).not.toHaveBeenCalled();
  expect(api.resultModels).toHaveBeenCalledWith(expect.objectContaining({ projectId }));
  // Nothing loads the site before somebody looks at it.
  expect(api.resultWebsiteFrame).not.toHaveBeenCalled();
  await tab('project');
  expect(node('.result-site-image img')).toBeTruthy();
  await tab('models');
  await act(async () => node('.result-studio-connect')!.click());
  await act(async () => node('.result-preview-choices button')!.click());
  expect(api.resultStudioTargets).toHaveBeenCalledTimes(1);
  expect(api.resultModels).toHaveBeenCalledTimes(1);
  const path = node('.result-preview-choices input')!;
  const setPath = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(path, value);
    path.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await setPath('Workspace/../Crane');
  expect(node('.result-preview-choices button:last-child')!.hasAttribute('disabled')).toBe(true);
  await setPath('Workspace/Dock/Crane');
  await act(async () => {
    const select = node('.result-preview-choices select') as HTMLSelectElement;
    select.value = cardId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => node('.result-preview-choices button:last-child')!.click());
  expect(api.resultModels).toHaveBeenCalledTimes(1);
  expect(node('.result-studio-approval')?.textContent).toContain('Workspace/Dock/Crane');
  await act(async () => node('.result-studio-approval button')!.click());
  expect(api.resultModels).toHaveBeenLastCalledWith(expect.objectContaining({
    projectId, studioId: 'window', studioPath: 'Workspace/Dock/Crane', studioCardId: cardId,
  }));
  expect(text()).toContain('Objekt nicht gefunden');
  expect(node('.result-studio-binding')?.textContent).not.toContain('Pfad auf diesem Gerät merken');
  expect(text()).not.toContain('BranchloomPreview');
  await act(async () => node('.result-studio-binding button')!.click());
  expect(onOpenCard).toHaveBeenCalledWith(cardId);
  await act(async () => node('.result-studio-disconnect')!.click());
  expect(api.resultModels).toHaveBeenLastCalledWith(expect.objectContaining({ projectId, studioId: null }));
  expect(text()).not.toContain('Workspace/Dock/Crane');
  await tab('project');
  expect(node('.result-website')!.closest<HTMLElement>('[role=tabpanel]')!.hidden).toBe(false);
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.resultWebsiteFrame).toHaveBeenCalledTimes(1);
  api.extensionCatalog.mockResolvedValue([]);
  await act(async () => { window.dispatchEvent(new Event('branchloom:extensions-changed')); });
  expect(node('.result-studio-connect')).toBeNull();
});

it.each([
  ['incomplete', 'In diesem Bild können Inhalte fehlen.'],
  ['clipped', 'Das Bild zeigt nur einen Ausschnitt.'],
  ['script-shell', 'Diese Seite braucht JavaScript.'],
] as const)('explains %s at the screenshot without suggesting lost test evidence', async (kind, hint) => {
  const frame = { kind: 'image', image: png, width: 1024, height: 768, clipped: false, incomplete: false };
  const api = Object.assign(studio(), {
    resultWebsiteFrame: vi.fn().mockResolvedValueOnce(kind === 'script-shell' ? { kind } : { ...frame, [kind]: true })
      .mockResolvedValueOnce(frame),
  });
  await mount(api);
  await tab('project');
  const message = () => node('.result-site [role=status]')?.textContent;
  expect(message()).toContain(hint);
  expect(message()).not.toContain('Nachweise');
  expect(Boolean(node('.result-site-image img'))).toBe(kind !== 'script-shell');
  await act(async () => node('.result-site button:last-child')!.click());
  expect(message()).toBeUndefined();
  expect(node('.result-site-image img')).toBeTruthy();
  expect(api.resultWebsiteFrame).toHaveBeenLastCalledWith({ projectId, head, mobile: true });
});

it('accepts one complete Workspace literal and never extracts a prefix from invalid or ambiguous text', () => {
  expect(reportedStudioPath('Studio: Workspace/Dock/Crane')).toBe('Workspace/Dock/Crane');
  expect(reportedStudioPath('Revised `Workspace/Port β/Crane 2`.')).toBe('Workspace/Port β/Crane 2');
  for (const report of [
    'Workspace/', 'Workspace/../Crane', 'Workspace/Ship//Sail', 'Workspace/Ship/', 'workspace/Ship',
    'Workspace/Ship..', 'Workspace/Ship…', 'Workspace/Ship\nand another object…', 'Workspace/Ship\n/Sail',
    'Studio: Workspace/Ship or Raft',
    'Workspace/Ship\nWorkspace/Raft', '`Workspace/Ship` /Sail', '`Workspace/Ship`/Sail',
    '`Workspace/Ship` and `Workspace/Boat`', '`Workspace/Ship`\nWorkspace/../Wrong', '`Workspace/Ship',
    'C:\\Users\\Workspace/Ship', 'https://local/Workspace/Ship', 'Workspace/Ship?access=1',
    '`Workspace/Ship\u202eabc`', '`Workspace/Ship\u200babc`', 'Workspace/Ship*', 'Workspace/Ship();',
    'Workspace/' + 'a'.repeat(111), 'Workspace/' + 'a/'.repeat(16) + 'b',
  ]) expect(reportedStudioPath(report), report).toBeUndefined();
});

function withAgentReport(message = 'Revised `Workspace/Dock/Blue Crane`.') {
  const sessionId = 'session-1';
  const local = { ...snapshot, agents: [], sessions: [{ projectId, cardId, id: sessionId, state: 'exited',
    startedAt: '2026-03-10T11:00:00Z', endedAt: at, exitCode: 0, worktreePath: 'worktree',
    output: 'Workspace/TerminalOnly' }] } as ProjectSnapshot;
  const evidence = [{ projectId, cardId, sessionId, finalMessage: message, launch: {
    sessionId, agentKind: 'codex', mode: 'one-shot', git: { scope: 'card-worktree' },
  } }] as SessionRunEvidence[];
  return { snapshot: local, items: agentRunReports(local, 'de', evidence), feed: { evidence } as Props['feed'] };
}

function studioForSuggestions() {
  return Object.assign(studio(), {
    extensionCatalog: vi.fn().mockResolvedValue([{ id: 'studio-models', enabled: true }]),
    resultModels: vi.fn().mockResolvedValue({ models: [], rejected: 0 }),
    resultStudioTargets: vi.fn().mockResolvedValue([{ id: 'window', file: 'Harbor.rbxlx' }]),
  });
}

it.each([false, true])('remembers only a confirmed path on request and never reuses Studio access (team %s)', async team => {
  const api = studioForSuggestions();
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  onTestFinished(() => { context.mockRestore(); });
  const objectPath = 'Workspace/Dock/Crane';
  const model = { id: 'studio:crane', source: 'studio', revision: 'v1', name: 'Crane',
    skipped: 0, data: { kind: 'parts', parts: [] } };
  api.resultModels.mockImplementation(async ({ studioId }) => studioId
    ? { models: [model], rejected: 0, studio: { id: studioId, file: 'Harbor.rbxlx', objectPath, cardId } }
    : { models: [], rejected: 0 });
  const key = 'branchloom:studio-path:v1:' + JSON.stringify([projectId,
    team ? remote.workspaceId : null, team ? remote.expectedMemberId : null]);
  onTestFinished(() => { localStorage.removeItem(key); });
  const { render } = await mount(api, team ? { remote, snapshot: null } : {});
  const open = () => act(async () => node('.result-studio-connect')!.click());
  const field = () => node('.result-preview-choices input') as HTMLInputElement;
  await open();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), objectPath);
    field().dispatchEvent(new Event('input', { bubbles: true }));
    const select = node('.result-preview-choices select') as HTMLSelectElement;
    select.value = cardId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => node('.result-preview-choices button')!.click());
  await act(async () => node('.result-preview-choices button:last-child')!.click());
  await act(async () => node('.result-studio-approval button')!.click());
  expect(localStorage.getItem(key)).toBeNull();
  const remember = node('.result-studio-binding button:nth-last-child(2)')!;
  expect(remember.textContent).toBe('Pfad auf diesem Gerät merken');
  await act(async () => remember.click());
  expect(localStorage.getItem(key)).toBe(objectPath);
  await act(async () => node('.result-studio-disconnect')!.click());
  api.resultModels.mockClear();
  api.resultStudioTargets.mockClear();
  if (team) {
    const another = { ...remote, expectedMemberId: 'other' };
    const otherMember = { projects: [{ id: projectId, canStartAgent: true }],
      member: { id: another.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } };
    api.teamWorkspace.mockResolvedValueOnce(otherMember).mockResolvedValueOnce(otherMember);
    await render({ remote: another });
  } else {
    await render({ projectId: 'other', snapshot: { ...snapshot, project: { ...snapshot.project, id: 'other' } } });
  }
  await open();
  expect(field().value).toBe('');
  expect(node('.result-studio-saved')).toBeNull();
  await render();
  await open();
  expect(field().value).toBe(objectPath);
  expect((node('.result-preview-choices select') as HTMLSelectElement).value).toBe('');
  expect(node('.result-studio-approval')).toBeNull();
  expect(api.resultStudioTargets).not.toHaveBeenCalled();
  expect(api.resultModels.mock.calls.every(([request]) => !request.studioId && !request.studioPath && !request.studioCardId)).toBe(true);
  await act(async () => node('.result-studio-saved button')!.click());
  expect(localStorage.getItem(key)).toBeNull();
  expect(field().value).toBe('');
  expect(node('.result-studio-saved')).toBeNull();
});

it('ignores malformed Studio preferences and drops the private prefill on a linked board', async () => {
  const api = studioForSuggestions();
  const key = 'branchloom:studio-path:v1:' + JSON.stringify([projectId, null, null]);
  onTestFinished(() => { localStorage.removeItem(key); });
  localStorage.setItem(key, 'Workspace/../Crane');
  const { render } = await mount(api);
  await act(async () => node('.result-studio-connect')!.click());
  const field = () => node('.result-preview-choices input') as HTMLInputElement;
  expect(field().value).toBe('');
  localStorage.setItem(key, 'Workspace/Private');
  const linked = { snapshot: { ...snapshot, team: { workspaceId: 'space', revisions: {} } } };
  await render(linked);
  expect(field().value).toBe('');
  await render();
  expect(field().value).toBe('Workspace/Private');
  await render(linked);
  expect(field().value).toBe('');
  expect(node('.result-studio-saved')).toBeNull();
  expect(api.resultStudioTargets).not.toHaveBeenCalled();
  expect(api.resultModels.mock.calls.every(([request]) => !request.studioId && !request.studioPath)).toBe(true);
});

it.each([false, true])('fills the card and editable path locally and waits for separate window and path approval (draft %s)', async draft => {
  const api = studioForSuggestions();
  await mount(api, withAgentReport());
  if (draft) await selectCapture('Modellquelle', cardId);
  await act(async () => node('.result-studio-connect')!.click());
  const offer = node('.result-studio-offers button')!;
  expect(offer.textContent).toContain('Import');
  expect(offer.textContent).toContain('Workspace/Dock/Blue Crane');
  expect(text()).not.toContain('TerminalOnly');
  const path = node('.result-preview-choices input') as HTMLInputElement;
  expect(path.value).toBe('');
  await act(async () => offer.click());
  expect((node('.result-preview-choices select') as HTMLSelectElement).value).toBe(cardId);
  expect(path.value).toBe('Workspace/Dock/Blue Crane');
  expect(api.resultStudioTargets).not.toHaveBeenCalled();
  await act(async () => node('.result-preview-choices button')!.click());
  expect(api.resultStudioTargets).toHaveBeenCalledWith({ projectId });
  await act(async () => node('.result-preview-choices button:last-child')!.click());
  expect(node('.result-studio-approval')?.textContent).toContain('Harbor.rbxlx');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(path, 'Workspace/Dock/Red Crane');
    path.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(node('.result-studio-approval')).toBeNull();
  await act(async () => node('.result-preview-choices button:last-child')!.click());
  expect(node('.result-studio-approval')?.textContent).toContain('Workspace/Dock/Red Crane');
  expect(api.resultModels.mock.calls.every(([request]) => !request.studioId && !request.studioPath)).toBe(true);
  const count = api.resultModels.mock.calls.length;
  await act(async () => node('.result-studio-approval button')!.click());
  expect(api.resultModels).toHaveBeenCalledTimes(count + 1);
  expect(api.resultModels).toHaveBeenLastCalledWith({
    projectId, studioId: 'window', studioPath: 'Workspace/Dock/Red Crane', studioCardId: cardId,
  });
});

it('withdraws stale suggestions and never substitutes another session, worktree, project or team report', async () => {
  const api = studioForSuggestions();
  const valid = withAgentReport();
  const item = valid.items[0]!;
  const { render } = await mount(api, valid);
  await act(async () => node('.result-studio-connect')!.click());
  await act(async () => node('.result-studio-offers button')!.click());
  await act(async () => node('.result-preview-choices button')!.click());
  await act(async () => node('.result-preview-choices button:last-child')!.click());
  expect(node('.result-studio-approval')).toBeTruthy();
  for (const items of [
    [{ ...item, superseded: true }], [{ ...item, checkFailed: true }], [{ ...item, cardId: 'card-b' }],
    [{ ...item, projectId: 'other' }], [{ ...item, sessionId: 'other' }], [{ ...item, canOpenCard: false }],
    [{ ...item, state: 'stopped' as const }], [{ ...item, source: 'team' as const }],
  ]) {
    await render({ items });
    expect(node('.result-studio-approval')).toBeNull();
    expect(node('.result-studio-offers')).toBeNull();
  }
  await render({ feed: undefined });
  expect(node('.result-studio-offers')).toBeNull();
  await render({ snapshot: { ...valid.snapshot, sessions: valid.snapshot.sessions.map(s => ({ ...s, worktreePath: null })) } });
  expect(node('.result-studio-offers')).toBeNull();
  await render(withAgentReport('Revised `Workspace/Dock/Blue\u202e Crane`.'));
  expect(node('.result-studio-offers')).toBeNull();
  await render({ snapshot: { ...valid.snapshot, team: { workspaceId: 'workspace', revisions: {} } } });
  expect(node('.result-studio-offers')).toBeNull();
  expect(api.resultModels.mock.calls.every(([request]) => !request.studioId && !request.studioPath)).toBe(true);
});

it('refreshes for confirmed run changes and rechecks only the latest local worktree, without guessing a Studio target', async () => {
  const api = Object.assign(studio(), { resultModels: vi.fn().mockResolvedValue({ models: [], rejected: 0 }) });
  const { render } = await mount(api);
  await render({ snapshot: { ...snapshot, sessions: [{ id: 'run', cardId, projectId, worktreePath: 'worktree' }] } as ProjectSnapshot,
    items: [{ id: 'event', projectId, cardId, sessionId: 'run', source: 'local', state: 'finished',
      cardTitle: 'Harbor', agentName: 'Agent', label: 'Done', at }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(api.resultModels).toHaveBeenLastCalledWith({ projectId, draft: { cardId } });
  expect(api.resultModels.mock.calls.every(([request]) => !request.studioId)).toBe(true);
});

it.each([false, true])('opens the optional check only on request with the verified project scope (team %s)', async team => {
  const api = Object.assign(studio(), { projectCheck: vi.fn().mockResolvedValue({
    profiles: [], targets: [], revision: 'r1', phase: 'idle', message: '', history: [], calls: 0, canRepair: false,
  }) });
  api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId, canStartAgent: true, canReadCode: true }],
    member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } });
  const { onClose } = await mount(api, team ? { remote, snapshot: null } : {});
  expect(api.projectCheck).not.toHaveBeenCalled();
  await act(async () => { node('.project-check-open')!.click(); });
  expect(api.projectCheck.mock.calls).toEqual([[{ scope: team ? remote : { projectId }, action: 'view' }]]);
  expect(node('.project-check')).toBeTruthy();
  if (team) {
    // The same reader can still see the project, but can no longer run a check.
    api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId, canStartAgent: false, canReadCode: true }],
      member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(node('.result-preview-switch')).toBeTruthy();
    expect(node('.project-check-open')).toBeNull();
  } else {
    await act(async () => { node('.project-check')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(document.activeElement).toBe(node('.project-check-open'));
  }
  expect(node('.project-check')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(api.projectCheck).toHaveBeenCalledTimes(1);
});

it('does not open a project check without affirmative read permission even with team start rights', async () => {
  const api = Object.assign(studio(), { projectCheck: vi.fn() });
  await mount(api, { remote, snapshot: null });
  expect(node('.result-preview-switch')).toBeTruthy();
  expect(node('.project-check-open')).toBeNull();
  expect(api.projectCheck).not.toHaveBeenCalled();
});

it.each(['owner', 'editor'])('requires a confirmed owner before checking a locally hosted team project (%s)', async role => {
  const api = Object.assign(studio(), { projectCheck: vi.fn().mockResolvedValue({
    profiles: [], targets: [], revision: 'r1', phase: 'idle', message: '', history: [], calls: 0, canRepair: false,
  }) });
  api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId, canStartAgent: true, canReadCode: true }],
    member: { id: remote.expectedMemberId, role, workspaceId: remote.workspaceId, revokedAt: null } });
  await mount(api, { snapshot: { ...snapshot, team: { workspaceId: remote.workspaceId, revisions: {} } } });
  expect(api.projectCheck).not.toHaveBeenCalled();
  if (role === 'owner') {
    await act(async () => { node('.project-check-open')!.click(); });
    expect(api.projectCheck).toHaveBeenCalledWith({ scope: remote, action: 'view' });
    api.teamWorkspace.mockRejectedValue(new Error('revoked'));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
  }
  expect(node('.project-check-open')).toBeNull();
  expect(node('.project-check')).toBeNull();
});

it('never queries a personal checkout for a remote project and clears model access on revocation', async () => {
  const api = Object.assign(studio(), { resultModels: vi.fn().mockResolvedValue({ models: [], rejected: 0 }) });
  await mount(api, { remote, snapshot: null });
  expect(api.resultModels).toHaveBeenCalledWith(expect.objectContaining({ projectId, remote }));
  api.teamWorkspace.mockRejectedValue(new Error('revoked'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(node('.result-preview')).toBeNull();
  expect(node('[role=alert]')).toBeTruthy();
  expect(api.resultModels.mock.calls.every(([request]) => request.remote?.expectedMemberId === remote.expectedMemberId)).toBe(true);
});
const projectId = 'project';
const at = '2026-03-10T12:00:00Z';
const head = 'a'.repeat(40);
const live = { projectId, id: 'preview', head, state: 'live' };
const cardId = 'card-a';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl4bPgAAAAASUVORK5CYII=';
const shot = { id: 'qa1', cardId, endedAt: at, requestedUrl: 'https://example.invalid/page', viewportWidth: 1280, viewportHeight: 800, status: 'passed' };
const run = { projectId, id: 'run', cardId, branch: 'draft', state: 'ready', managed: true,
  port: 4242, url: 'http://127.0.0.1:4242/', output: 'hidden output' };
const cards = [cardId, 'card-b'].map((id, i) => ({ projectId, id, updatedAt: at, title: i ? 'Layout' : 'Import' }));
const snapshot = { project: { id: projectId }, cards } as ProjectSnapshot;
const remote = { workspaceId: 'workspace', projectId, expectedMemberId: 'member' };
const report = { projectId, head, commits: [{ hash: head, subject: 'Handle empty rows', committedAt: at }],
  integrationReceipts: [{ cardId, cardTitle: 'Import', integratedHead: head, integratedAt: at, headPresence: 'present', targetBranch: 'main' }] };

function studio() {
  return {
    projectChangelog: vi.fn().mockResolvedValue(report),
    integrationQueue: vi.fn().mockResolvedValue([{ cardId: 'card-b', projectId, state: 'queued', sourceHead: 'b'.repeat(40), updatedAt: at }]),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head, available: true }),
    projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
    startProjectStaticPreview: vi.fn().mockResolvedValue(live),
    openProjectStaticPreview: vi.fn().mockResolvedValue(undefined),
    stopProjectStaticPreview: vi.fn().mockResolvedValue(null),
    cardDevEnvironment: vi.fn().mockResolvedValue(null),
    listProjectQaCaptures: vi.fn().mockResolvedValue({ items: [] }), cardQaScreenshot: vi.fn().mockResolvedValue(png),
    cardQaReports: vi.fn().mockResolvedValue([]),
    verifyCardDevEnvironment: vi.fn().mockResolvedValue(run),
    startCardDevEnvironment: vi.fn(), openCardPreview: vi.fn().mockResolvedValue(run),
    teamWorkspace: vi.fn().mockResolvedValue({ projects: [{ id: projectId, canStartAgent: true }],
      member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } }),
    teamBoard: vi.fn().mockResolvedValue({ cards, recentMemberRuns: [], observedAt: at }),
    teamAgentSetup: vi.fn(),
    reviewBaseHistory: vi.fn().mockResolvedValue({ projectId, entries: [{
      revision: 3, commit: 'e'.repeat(40), adoptedAt: at,
      sources: cards.map(card => ({ cardId: card.id, runId: 'run-' + card.id })),
    }] }),
  };
}

const node = (selector: string) => document.querySelector<HTMLElement>('.project-result-view ' + selector);
const text = () => document.body.textContent;
const click = (suffix: string) => act(async () => { node('.project-result-' + suffix)!.click(); });

function setup(api: ReturnType<typeof studio>) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['show', 'showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value(this: HTMLDialogElement) {
      this.open = method !== 'close';
    } });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    restore.forEach(cleanup => cleanup());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  return root;
}

const tab = (name: string) => act(async () => node(`[data-tab=${name}]`)!.click());

async function mount(api = studio(), options: Partial<Props> = {}) {
  const root = setup(api);
  const callbacks = { onClose: vi.fn(), onOpenCard: vi.fn(), onBrowser: vi.fn(), onChanges: vi.fn(), onFeed: vi.fn(), onCheck: vi.fn() };
  const render = (next: Partial<Props> = {}) => act(async () => {
    root.render(<ProjectResultView projectId={projectId} projectName="Demo" snapshot={snapshot}
      language="de" items={[]} {...callbacks} {...options} {...next} />);
  });
  await render();
  return { api, render, ...callbacks };
}

function separateResults() {
  const sessions = cards.map(({ id }) => ({ id: 'run-' + id, projectId, cardId: id, worktreePath: 'work-' + id,
    agentId: 'agent', state: 'exited' as const, exitCode: 0, output: '', startedAt: at, endedAt: at }));
  const items = sessions.map(({ id, cardId }, i) => ({ id, source: 'local' as const, state: 'finished' as const,
    cardId, projectId, sessionId: id, cardTitle: cards[i]!.title, agentName: 'Agent', label: 'Fertig', at }));
  const choices = cards.map(({ id, title }, i) => ({ cardId: id, title, sourceHead: (i ? 'b' : 'c').repeat(40) }));
  const api = Object.assign(studio(), {
    runResults: vi.fn().mockResolvedValue(sessions.map(({ id }, i) => ({
      run: { id, changes: { base: head, head: choices[i]!.sourceHead, files: 1, added: 2, removed: 0, open: false } },
      commits: [], commitCount: 0, inProject: false,
    }))),
    resultBatchCandidates: vi.fn().mockResolvedValue(choices), previewResultBatch: vi.fn(),
    integrationEvidence: vi.fn().mockResolvedValue(null),
    testResultBatch: vi.fn(), integrateResultBatch: vi.fn(), enqueueIntegration: vi.fn(), approveIntegration: vi.fn(),
  });
  api.integrationQueue.mockResolvedValue([]);
  return { api, items, local: { ...snapshot, sessions } };
}

it('opens the joint chooser from the overview or card, moves focus and preserves a choice without taking either route', async () => {
  const { api, items, local } = separateResults();
  await mount(api, { items, snapshot: local });
  const pane = node('.project-result-content')!;
  const jump = node('.result-day [data-group=needs] .result-batch-link')!;
  expect(jump.textContent).toBe('Karten für gemeinsamen Test wählen');
  expect(api.resultBatchCandidates).not.toHaveBeenCalled();
  pane.scrollTop = 320;
  jump.focus();
  await act(async () => jump.click());
  const title = node('.batch-results .result-action-title')!;
  expect(node('[data-tab=checks]')?.getAttribute('aria-selected')).toBe('true');
  expect(title.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(title);
  expect(pane.scrollTop).toBe(0);
  const first = node('.batch-selection input') as HTMLInputElement;
  await act(async () => first.click());
  expect(first.checked).toBe(false);
  await tab('cards');
  await act(async () => node('.result-day-actions .secondary-button')!.click());
  expect(node('.result-overview-actions .primary-button')).toBeTruthy();
  await act(async () => node('.result-overview-actions .result-batch-link')!.click());
  expect(document.activeElement).toBe(title);
  expect(node('.batch-selection input')).toBe(first);
  expect(first.checked).toBe(false);
  expect(api.resultBatchCandidates).toHaveBeenCalledExactlyOnceWith(projectId);
  for (const action of [api.enqueueIntegration, api.approveIntegration, api.previewResultBatch, api.testResultBatch, api.integrateResultBatch])
    expect(action).not.toHaveBeenCalled();
});

it('opens only the pending card’s Changes, even with identical titles, without continuing its adoption', async () => {
  const { api, items, local } = separateResults();
  const onShowChanges = vi.fn(), onWorktree = vi.fn();
  const choices = cards.map(({ id }, index) => ({ cardId: id, title: 'Layout', sourceHead: (index ? 'b' : 'c').repeat(40),
    ...(index === 1 && { individualPending: true }) }));
  api.resultBatchCandidates.mockResolvedValue(choices);
  api.integrationQueue.mockResolvedValue(choices.map(row => ({ ...row, projectId, state: 'ready', sourceKind: 'local-run', updatedAt: at })));
  const { render, onOpenCard } = await mount(api, { items, snapshot: local, onShowChanges, onWorktree });
  await act(async () => node('.result-batch-link')!.click());
  const action = '.batch-individual button';
  expect(node(action)?.textContent).toContain('Layout · card-b');
  expect(node('.batch-selection .secondary-button')?.hasAttribute('disabled')).toBe(true);
  await act(async () => node(action)!.click());
  expect(onShowChanges).toHaveBeenCalledExactlyOnceWith('card-b');
  await act(async () => node('.batch-selection label:nth-of-type(2) input')!.click());
  expect(node(action)).toBeNull();
  await act(async () => node('.batch-selection label:nth-of-type(2) input')!.click());
  await render({ snapshot: { ...local, cards: local.cards.filter(card => card.id === cardId) } });
  expect(node(action)).toBeNull();
  for (const call of [onOpenCard, onWorktree, api.previewResultBatch, api.testResultBatch, api.integrateResultBatch,
    api.enqueueIntegration, api.approveIntegration]) expect(call).not.toHaveBeenCalled();
});

it('keeps an older queue warning without guessing a destination and rereads only after the next click', async () => {
  const { api, items, local } = separateResults();
  const onShowChanges = vi.fn();
  api.previewResultBatch.mockRejectedValue(Error('Prüfe zuerst den wartenden Eintrag der Integrationswarteschlange für diesen Zielbranch.'));
  await mount(api, { items, snapshot: local, onShowChanges, language: 'en' });
  await act(async () => node('.result-batch-link')!.click());
  await act(async () => node('.batch-selection .secondary-button')!.click());
  expect(node('.batch-selection [role=alert]')?.textContent).toContain('pending merge');
  expect(node('.batch-individual')).toBeNull();
  expect(api.resultBatchCandidates).toHaveBeenCalledTimes(1);
  await act(async () => node('.batch-selection button')!.click());
  expect(api.resultBatchCandidates).toHaveBeenCalledTimes(2);
  expect(api.previewResultBatch).toHaveBeenCalledTimes(1);
  expect(onShowChanges).not.toHaveBeenCalled();
});

it('counts current local cards only and leaves eligibility to the chooser', async () => {
  const { api, items, local } = separateResults();
  api.resultBatchCandidates.mockResolvedValue([]);
  const { render } = await mount(api, { items, snapshot: local });
  await render({ items: [items[0]!, { ...items[1]!, superseded: true }] });
  expect(node('.result-batch-link')).toBeNull();
  await render({ snapshot: { ...local, sessions: local.sessions.map((s, i) => i ? { ...s, worktreePath: null } : s) } });
  expect(node('.result-batch-link')).toBeNull();
  await render({ snapshot: { ...local, team: { workspaceId: 'team', revisions: {} } } });
  expect(node('.result-batch-link')).toBeNull();
  await render();
  await act(async () => node('.result-batch-link')!.click());
  expect(node('.batch-selection [role=status]')?.textContent).toContain('laufende Abläufe, offene Fragen und fehlende Freigaben');
  expect(node('.batch-selection')?.textContent).not.toContain('npm');
  expect(node('.batch-selection button')).toBeNull();
  expect(api.resultBatchCandidates).toHaveBeenCalledExactlyOnceWith(projectId);
});

function roundHistory() {
  const flow = (id: string, card: string) => ({
    id, projectId, name: id, cardIds: [card], state: 'done' as const, currentStep: 0, createdAt: at, updatedAt: at,
    steps: [{ id: 'step', columnId: 'work', agentId: 'agent', requireApproval: false }],
    plan: { runId: id, after: [], instructions: ['Build'], task: 'Task ' + id, name: 'Same name' },
  });
  const local: ProjectSnapshot = { ...snapshot, columns: [], sessions: [],
    workflows: [flow('other', 'card-b'), flow('latest', cardId)],
    workflowRound: { id: 'recent', runId: 'latest', startedAt: at, endedAt: at, reason: 'complete', limits: null, attempts: [] },
  };
  const last = { projectId, runId: 'latest', id: 'recent', startedAt: at, endedAt: at, reason: 'complete',
    newerId: null, olderId: 'previous',
    tasks: [{ workflowId: 'latest', cardId, currentIssue: null, hasWorktree: false, savedIntegration: null,
      attempts: [{ stepIndex: 0, startedAt: at, approved: true, sessionId: 'session', outcome: 'completed',
        questions: [{ id: 'q', text: 'Which color?', inbox: true, answered: false }] }] }],
    trial: { id: 'b'.repeat(64), resultHead: 'b'.repeat(40), testedAt: at, cardIds: [cardId], pages: ['index.html'] },
  };
  const earlier = { ...last, id: 'previous', olderId: null, newerId: 'recent',
    trial: { ...last.trial, id: 'c'.repeat(64), resultHead: 'c'.repeat(40) } };
  const api = Object.assign(studio(), {
    workflowRoundResults: vi.fn().mockResolvedValue(last),
    workflowRoundTrialPage: vi.fn(async (input: object) => ({ ...input, frame: { kind: 'image', image: png, width: 1, height: 1 } })),
  });
  const toggle = () => act(async () => node('.result-checks .wf-round-results > button')!.click());
  return { local, api, earlier, toggle };
}

it('asks before leaving a hidden or visible test comment, never on tab changes or child Escape', async () => {
  const { api, local } = separateResults();
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  const shared = Object.assign(api, {
    saveTrialFeedback: vi.fn(),
    lastResultTrial: vi.fn().mockResolvedValue({ projectId, id: 'check', reportFeedbackId: 'grant',
      targetHead: head, targetBranch: 'main', resultHead: 'f'.repeat(40), testedAt: at,
      scriptName: 'check', pages: [], changes: [], cards: cards.map(({ id, title }) => ({ cardId: id, title, sourceHead: head })) }),
  });
  const { onClose, render } = await mount(shared, { inline: true, snapshot: local });
  await tab('checks');
  await act(async () => node('.batch-trial .trial-feedback-start')!.click());
  const target = node('.trial-feedback select') as HTMLSelectElement;
  await act(async () => { target.value = cardId; target.dispatchEvent(new Event('change', { bubbles: true })); });
  const field = node('.trial-feedback textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My private draft');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const escape = () => new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', cancelable: true });
  const nested = document.createElement('dialog');
  node('header')!.append(nested);
  await act(async () => {
    nested.dispatchEvent(escape());
    nested.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }));
    nested.remove();
  });
  await tab('cards');
  expect(ask).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(canLeaveFeedback()).toBe(false);
  expect(canCloseResults()).toBe(false);
  await click('close');
  await tab('checks');
  await act(async () => { field.focus(); field.dispatchEvent(escape()); });
  expect(onClose).not.toHaveBeenCalled();
  expect(ask).toHaveBeenCalledTimes(4);
  expect(ask.mock.calls.flat().join(' ')).not.toContain('My private draft');
  expect((node('.trial-feedback textarea') as HTMLTextAreaElement).value).toBe('My private draft');
  ask.mockReturnValueOnce(true);
  await click('close');
  expect(onClose).toHaveBeenCalledOnce();
  await render({ projectId: 'different' });
  expect(node('.trial-feedback')).toBeNull();
  expect(canLeaveFeedback()).toBe(true);
  expect(ask).toHaveBeenCalledTimes(5);
  expect(shared.saveTrialFeedback).not.toHaveBeenCalled();
});

it('keeps one feedback draft across the current test and an earlier round until cancel or withdrawal', async () => {
  const { local, api, earlier, toggle } = roundHistory();
  local.workflows = local.workflows.map(flow => ({ ...flow, plan: { ...flow.plan!, runId: 'latest' } }));
  const contributions = cards.map(({ id, title }, i) => ({ cardId: id, title, sourceHead: (i ? 'd' : 'e').repeat(40) }));
  const current = { projectId, id: 'f'.repeat(64), resultHead: 'f'.repeat(40), testedAt: '2026-03-11T12:00:00Z' };
  const shared = Object.assign(api, {
    resultBatchCandidates: vi.fn().mockResolvedValue([]), saveTrialFeedback: vi.fn(),
    lastResultTrial: vi.fn().mockResolvedValue({ ...current, targetBranch: 'main', targetHead: head, pages: [], changes: [],
      scriptName: 'check', cards: contributions, reportFeedbackId: 'current' }),
  });
  const activationId = local.workflowRound!.id;
  api.workflowRoundResults.mockResolvedValue({ ...earlier, id: activationId, newerId: null,
    tasks: [...earlier.tasks, { ...earlier.tasks[0]!, workflowId: 'other', cardId: 'card-b', attempts: [] }],
    trial: { ...earlier.trial, cardIds: cards.map(c => c.id), feedback: { ...current, reportFeedbackId: 'earlier',
      cards: contributions.map((row, i) => ({ ...row, roundHead: (i ? '7' : '8').repeat(40) })),
      round: { kind: 'historical', activationId, runId: 'latest', id: earlier.trial.id,
        resultHead: earlier.trial.resultHead, testedAt: earlier.trial.testedAt } } } });
  const { render } = await mount(shared, { snapshot: local });
  await tab('checks');
  await toggle();
  const start = (scope: string) => node(scope + ' .trial-feedback-start') as HTMLButtonElement;
  const old = '.wf-round-results', recent = '.batch-trial';
  await act(async () => start(old).click());
  const select = node(old + ' .trial-feedback select') as HTMLSelectElement;
  await act(async () => { select.value = cardId; select.dispatchEvent(new Event('change', { bubbles: true })); });
  const text = node(old + ' .trial-feedback textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Earlier import');
    text.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(start(recent).disabled).toBe(true);
  await act(async () => start(recent).click());
  await render({ snapshot: { ...local, cards: [...local.cards] } });
  expect(node(recent + ' .trial-feedback select')).toBeNull();
  expect(node(old + ' .trial-feedback textarea')).toBe(text);
  expect(text.value).toBe('Earlier import');
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  const cancel = () => act(async () => node(old + ' .trial-feedback > .trial-feedback-buttons:last-child button:last-child')!.click());
  await cancel();
  expect(text.value).toBe('Earlier import');
  expect(start(recent).disabled).toBe(true);
  ask.mockReturnValueOnce(true);
  await cancel();
  expect(ask).toHaveBeenCalledTimes(2);
  expect(start(recent).disabled).toBe(false);
  await act(async () => start(recent).click());
  expect(start(old).disabled).toBe(true);
  expect(node(recent + ' .trial-feedback select')).toBeTruthy();
  shared.lastResultTrial.mockResolvedValue(null);
  api.workflowRoundResults.mockResolvedValue(null);
  await render({ snapshot: { ...local, references: ['withdrawn'] } });
  expect(node('.trial-feedback')).toBeNull();
  expect(node('.trial-feedback-start')).toBeNull();
  expect(shared.saveTrialFeedback).not.toHaveBeenCalled();
});

it('opens completed round evidence from Checks on demand and uses the existing card and question actions', async () => {
  const { local, api, earlier, toggle } = roundHistory();
  const onQuestion = vi.fn();
  const { onOpenCard, render } = await mount(api, { snapshot: local, onQuestion });
  await tab('checks');
  expect(api.workflowRoundResults).not.toHaveBeenCalled();
  await toggle();
  expect(api.workflowRoundResults).toHaveBeenCalledExactlyOnceWith({ projectId, runId: 'latest' });
  const panel = node('.result-checks .wf-round-results')!;
  expect(panel.querySelector('select')?.value).toBe('latest');
  expect(panel.textContent).toContain('#bbbbbbbbbb');
  const press = (label: string) => act(async () => {
    const button = [...panel.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!;
    button.focus();
    button.click();
  });
  await press('Import');
  await press('Rückfrage öffnen');
  expect(onOpenCard).toHaveBeenCalledWith(cardId);
  expect(onQuestion).toHaveBeenCalledWith('q');
  api.workflowRoundResults.mockResolvedValueOnce(earlier);
  await press('Frühere Runde');
  expect(document.activeElement).toBe(panel.querySelector(':scope > button'));
  expect(api.workflowRoundResults).toHaveBeenLastCalledWith({ projectId, runId: 'latest', activationId: 'previous' });
  expect(panel.textContent).toContain('#cccccccccc');
  expect(panel.textContent).not.toContain('#bbbbbbbbbb');
  expect(api.workflowRoundTrialPage).not.toHaveBeenCalled();
  await press('Statische Ansicht öffnen');
  expect(api.workflowRoundTrialPage).toHaveBeenCalledWith({ projectId, runId: 'latest', activationId: 'previous',
    id: earlier.trial.id, page: 'index.html', viewport: 'desktop' });
  expect(panel.querySelector('img')?.src).toBe(png);
  await toggle();
  expect(panel.querySelector('img')).toBeNull();
  const labels = { de: 'Rundenergebnisse', en: 'Round results', fr: 'Résultats de la session',
    'zh-CN': '本轮结果', ru: 'Итоги серии' };
  for (const language of Object.keys(labels) as Array<keyof typeof labels>) {
    await render({ language });
    expect(node('.wf-round-results > button')?.textContent?.trim()).toBe(labels[language]);
  }
  expect(api.workflowRoundResults).toHaveBeenCalledTimes(2);
});

it('ignores a late result on plan change and never offers personal round history for team or active work', async () => {
  const { local, api, earlier, toggle } = roundHistory();
  const { render } = await mount(api, { snapshot: local });
  await tab('checks');
  let done!: (report: typeof earlier) => void;
  api.workflowRoundResults.mockImplementationOnce(() => new Promise(resolve => { done = resolve; })).mockResolvedValueOnce(null);
  await toggle();
  const select = node('.wf-round-results select') as HTMLSelectElement;
  select.focus();
  await act(async () => {
    select.value = 'other';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.activeElement).toBe(select);
  expect(api.workflowRoundResults).toHaveBeenLastCalledWith({ projectId, runId: 'other' });
  await act(async () => done(earlier));
  expect(node('.wf-round-results')!.textContent).toContain('Für diesen Ablauf wurde noch keine Runde beendet.');
  expect(node('.wf-round-trial')).toBeNull();
  await render({ snapshot: { ...local, workflows: local.workflows.slice(0, 1) } });
  expect(node('.wf-round-results')).toBeNull();
  await render({ snapshot: { ...local, workflowRound: { ...local.workflowRound!, endedAt: null, reason: null } } });
  expect(node('.wf-round-results')).toBeNull();
  await render({ snapshot: { ...local, team: { workspaceId: 'team', revisions: {} } } });
  expect(node('.wf-round-results')).toBeNull();
  await render({ snapshot: local, remote });
  expect(node('.wf-round-results')).toBeNull();
  expect(api.workflowRoundResults).toHaveBeenCalledTimes(2);
});

it.each([false, true])('shows one part at a time, keeps the others mounted and starts each at its top (team: %s)', async team => {
  await mount(studio(), team ? { inline: true, remote, snapshot: null } : { inline: true });
  const pane = node('.project-result-content')!;
  const bar = node('.result-preview-switch')!;
  const panels = () => [...document.querySelectorAll<HTMLElement>('[role=tabpanel]')];
  const open = () => panels().filter(panel => !panel.hidden).map(panel => document.getElementById(panel.getAttribute('aria-labelledby')!)!.dataset.tab);
  expect(pane.contains(bar)).toBe(false);
  expect(bar.textContent).toBe('KartenProjektstandAgentenPrüfungen');
  expect(open()).toEqual(['cards']);
  const checks = node('.result-checks')!;
  pane.scrollTop = 300;
  await tab('checks');
  expect(open()).toEqual(['checks']);
  expect(checks.isConnected).toBe(true);
  expect(pane.scrollTop).toBe(0);
  // The arrow keys go round, as in every other row of tabs.
  await act(async () => { bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(open()).toEqual(['cards']);
  expect((document.activeElement as HTMLElement).dataset.tab).toBe('cards');
});

it('does not silently substitute an old card folder for the finished project', async () => {
  const api = Object.assign(studio(), { resultModels: vi.fn().mockResolvedValue({ models: [], rejected: 0 }) });
  await mount(api, { start: { tab: 'project' },
    snapshot: { ...snapshot, sessions: [{ id: 'run', cardId, projectId, worktreePath: 'worktree' }] } as ProjectSnapshot,
    items: [{ id: 'event', projectId, cardId, sessionId: 'run', source: 'local', state: 'finished',
      cardTitle: 'Harbor', agentName: 'Agent', label: 'Done', at }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(node('[data-tab=project]')?.getAttribute('aria-selected')).toBe('true');
  expect(api.resultModels).toHaveBeenCalledWith(expect.objectContaining({ projectId }));
  expect(api.resultModels.mock.calls.some(([request]) => request.draft)).toBe(false);
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
});

it('lands on the finished project and explains how to try a website without opening a file or starting a preview', async () => {
  const api = Object.assign(studio(), { openResultDirectory: vi.fn().mockResolvedValue(undefined) });
  const { onBrowser } = await mount(api, { start: { tab: 'project' } });
  expect(node('[data-tab=project]')?.getAttribute('aria-selected')).toBe('true');
  const source = node('.result-website h3')!;
  expect(source.textContent).toContain('Letzte Änderung');
  expect(source.querySelector('bdi')?.textContent).toBe('Handle empty rows');
  expect(source.parentElement?.textContent).toContain('Schaltflächen');
  const help = node('details.project-result-how') as HTMLDetailsElement;
  expect(help.open).toBe(false);
  await act(async () => help.querySelector('summary')!.click());
  expect(help.open).toBe(true);
  expect(help.textContent).toContain('index.html');
  expect(help.textContent).toContain('vertraust');
  expect(help.textContent).toContain('Webvorschau');
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openResultDirectory).not.toHaveBeenCalled();
  expect(onBrowser).not.toHaveBeenCalled();
  await click('directory');
  expect(api.openResultDirectory).toHaveBeenCalledWith(projectId);
  await tab('cards');
  expect(node('[data-tab=cards]')?.getAttribute('aria-selected')).toBe('true');
  await tab('project');
  expect(help.open).toBe(true);
});

it('links separate Git and draft evidence and opens only the selected static revision on request', async () => {
  const { api, onOpenCard, onClose, onFeed, onChanges } = await mount();
  const dialog = document.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(node('h2'));
  expect(text()).toContain('Handle empty rows');
  expect(text()).toContain('Im Git-Verlauf dieses Stands');
  expect(text()).toContain('Zur Übernahme vorgemerkt');
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
  await click('static');
  expect(api.startProjectStaticPreview).toHaveBeenCalledWith(projectId);
  expect(api.openProjectStaticPreview).toHaveBeenCalledWith(projectId);
  await click('stop');
  expect(api.stopProjectStaticPreview).toHaveBeenCalledWith(projectId);
  await click('link');
  expect(onOpenCard).toHaveBeenCalledWith(cardId);
  await click('feed'); await click('history');
  expect(onFeed).toHaveBeenCalledOnce();
  expect(onChanges).toHaveBeenCalledOnce();
  await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await click('close');
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('withdraws stale receipts and refuses a preview when HEAD changes during preparation', async () => {
  const api = studio();
  const changed = 'd'.repeat(40);
  api.startProjectStaticPreview.mockResolvedValue({ ...live, head: changed });
  await mount(api);
  api.projectStaticPreviewAvailability.mockResolvedValue({ head: changed, available: true });
  await click('static');
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
  expect(text()).not.toContain('Im Git-Verlauf dieses Stands');
  expect(node('.project-result-static')).toBeNull();
  expect(node('[role=alert]')).toBeTruthy();
});

it('cancels preparation and ignores even a late successful response', async () => {
  const api = studio();
  let resolve!: (value: typeof live) => void;
  api.startProjectStaticPreview.mockReturnValue(new Promise(done => { resolve = done; }));
  await mount(api);
  await click('static');
  expect(node('.project-result-stop')?.textContent).toContain('abbrechen');
  await click('stop');
  await act(async () => { resolve(live); });
  expect(api.stopProjectStaticPreview).toHaveBeenCalledWith(projectId);
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
});

it('reopens the same live revision without a restart and withdraws a stale live state', async () => {
  const api = studio();
  api.projectStaticPreviewStatus.mockResolvedValue(live);
  await mount(api);
  expect(text()).toContain('Vorschau läuft');
  await click('static');
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openProjectStaticPreview).toHaveBeenCalledOnce();
  api.projectStaticPreviewStatus.mockResolvedValue({ ...live, state: 'head-changed' });
  api.projectStaticPreviewAvailability.mockResolvedValue({ available: true, head: 'f'.repeat(40) });
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(text()).not.toContain('Vorschau läuft');
  expect(node('.project-result-static')).toBeNull();
});

it('separates local run evidence from adoption and excludes other projects, team content and superseded attempts', async () => {
  const api = studio();
  api.integrationQueue.mockResolvedValue([]);
  api.projectChangelog.mockResolvedValue({ ...report, integrationReceipts: [] });
  const item = { source: 'local', state: 'finished', projectId, cardId, id: 'item', sessionId: 'session', at,
    cardTitle: 'Import', label: 'Prozess beendet', agentName: 'Agent A', commit: 'e'.repeat(40), report: 'Hidden report' } as const;
  const session = { id: 'session', projectId, cardId, agentId: 'agent', state: 'exited', startedAt: at, endedAt: at, exitCode: 0 };
  await mount(api, { snapshot: { ...snapshot, sessions: [session] } as Props['snapshot'], items: [item,
    { ...item, cardId: 'card-b', projectId: 'another-project', cardTitle: 'Other project' },
    { ...item, cardId: 'card-b', source: 'team', cardTitle: 'Other scope' },
    { ...item, cardId: 'card-b', superseded: true, cardTitle: 'Earlier attempt' }] });
  await act(async () => node('.result-day-list')!.click());
  expect(document.querySelectorAll('.result-item')).toHaveLength(1);
  expect(node('.result-item')?.textContent).toContain('Import');
  expect(node('.result-item [data-stage]')?.dataset.stage).toBe('ended');
  expect(node('.result-checks')?.textContent).toContain('Keine Übernahme');
  // A finished run has one place in the page. The list of checks does not repeat it as if it were an adoption.
  expect(node('.result-checks')?.textContent).not.toContain('Import');
  expect(text()).not.toMatch(/Other project|Other scope|Earlier attempt|Im Git-Verlauf dieses Stands/);
});

it('rechecks managed worktrees before opening the browser and never starts a server', async () => {
  const api = studio();
  api.projectStaticPreviewAvailability.mockResolvedValue({ head, available: false });
  api.cardDevEnvironment.mockResolvedValue(run);
  const { onBrowser } = await mount(api);
  expect(node('.project-result-static')).toBeNull();
  expect(text()).not.toContain('index.html');
  expect(text()).not.toContain(run.output);
  expect(api.openCardPreview).not.toHaveBeenCalled();
  await click('draft');
  expect(api.verifyCardDevEnvironment).toHaveBeenCalledWith({ cardId, expectedRunId: run.id });
  expect(api.openCardPreview).toHaveBeenCalledWith({ cardId, expectedRunId: run.id });
  expect(onBrowser).toHaveBeenCalledOnce();
  api.verifyCardDevEnvironment.mockResolvedValue({ ...run, id: 'replacement' });
  await click('draft');
  expect(api.openCardPreview).toHaveBeenCalledOnce();
  expect(api.startCardDevEnvironment).not.toHaveBeenCalled();
  expect(node('[role=alert]')).toBeTruthy();
});

it('enlarges a saved local screenshot and links its own card and report, ignoring hidden cards and URLs', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: [{ ...shot, cardId: 'other' }, shot, { ...shot, id: 'qa2' }] });
  api.cardQaScreenshot.mockResolvedValueOnce(png).mockResolvedValueOnce(shot.requestedUrl);
  const { onCheck, render } = await mount(api);
  expect(api.listProjectQaCaptures).toHaveBeenCalledWith(projectId);
  expect(api.cardQaScreenshot).toHaveBeenCalledTimes(2);
  expect(document.images).toHaveLength(1);
  expect(node('img')?.getAttribute('src')).toBe(png);
  expect(node('.project-result-capture')?.textContent).toContain('Import');
  expect(node('.project-result-capture time')?.getAttribute('datetime')).toBe(at);
  await click('capture');
  expect(node('.project-result-capture')?.getAttribute('aria-expanded')).toBe('true');
  await click('check');
  expect(onCheck).toHaveBeenCalledWith(cardId, shot.id);
  await render({ snapshot: { ...snapshot, cards: [] } });
  expect(document.images).toHaveLength(0);
  expect(text()).not.toContain('Gespeicherte QA-Aufnahmen');
});

it('limits image reads, rejects fake PNG data and discards late captures after switching to a team', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: Array.from({ length: 5 }, (_, i) => ({ ...shot, id: 'qa' + i })) });
  api.cardQaScreenshot.mockResolvedValue('data:image/png;base64,c3ludGhldGlj');
  const { render } = await mount(api);
  expect(api.cardQaScreenshot).toHaveBeenCalledTimes(3);
  expect(document.images).toHaveLength(0);
  let resolve!: (image: string) => void;
  api.cardQaScreenshot.mockReturnValue(new Promise(done => { resolve = done; }));
  await click('refresh');
  await render({ remote, snapshot: null });
  await act(async () => { resolve(png); });
  expect(document.images).toHaveLength(0);
  expect(api.listProjectQaCaptures).toHaveBeenCalledTimes(2);
});

const captures = [12, 11, 10, 9].map(hour => ({
  ...shot, id: 'qa-' + hour, requestedUrl: 'http://localhost:5173/orders?session=hidden#private',
  endedAt: new Date(Date.parse(at) - (12 - hour) * 3_600_000).toISOString(),
}));
const selectCapture = (label: string, value: string) => act(async () => {
  const select = node('select[aria-label="' + label + '"]') as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

it('compares dated captures beyond the three thumbnails and links both selected reports without visiting the route', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: [...captures].reverse(), moreAvailable: true });
  const { onCheck, onClose } = await mount(api);
  expect(api.cardQaScreenshot).toHaveBeenCalledTimes(3);
  expect(text()).toContain('sechs neuesten');
  await click('compare');
  expect(document.querySelectorAll('.project-result-pair img')).toHaveLength(2);
  expect(document.querySelector('.project-result-comparison .project-result-content')?.textContent).toContain('/orders');
  expect(text()).toContain('1280 × 800 px');
  expect(text()).not.toMatch(/session=|hidden|#private/);
  expect(node('select[aria-label="Vorher"]')?.textContent).not.toContain('qa-12');
  expect((node('select[aria-label="Vorher"]') as HTMLSelectElement).value).toBe('qa-11');
  await selectCapture('Vorher', 'qa-9');
  await selectCapture('Nachher', 'qa-10');
  expect(api.cardQaScreenshot.mock.calls.slice(-2)).toEqual([[{ cardId, reportId: 'qa-9' }], [{ cardId, reportId: 'qa-10' }]]);
  const checks = document.querySelectorAll<HTMLButtonElement>('.project-result-pair .project-result-check');
  await act(async () => { checks.forEach(button => button.click()); });
  expect(onCheck.mock.calls).toEqual([[cardId, 'qa-9'], [cardId, 'qa-10']]);
  expect(api.openCardPreview).not.toHaveBeenCalled();
  await act(async () => { document.querySelector('.project-result-comparison')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(onClose).not.toHaveBeenCalled();
  expect(document.querySelector('.project-result-comparison')).toBeNull();
});

it('never pairs different cards, routes, viewports, duplicate reports or tied timestamps and hides local evidence in team snapshots', async () => {
  const api = studio();
  const { render } = await mount(api);
  expect(text()).toContain('Noch keine QA-Aufnahmen');
  api.listProjectQaCaptures.mockResolvedValue({ items: [captures[0], { ...captures[1], cardId: 'card-b' },
    { ...captures[1], id: 'other-route', requestedUrl: 'http://localhost:5173/home' },
    { ...captures[1], id: 'mobile', viewportWidth: 390 }, { ...captures[1], id: 'tied', endedAt: at },
    { ...captures[1], id: 'qa-12' }] });
  await click('refresh');
  expect(node('.project-result-compare')).toBeNull();
  expect(text()).toContain('derselben Karte');
  await render({ snapshot: { ...snapshot, team: { workspaceId: 'workspace', revisions: {} } } });
  expect(document.images).toHaveLength(0);
  expect(api.listProjectQaCaptures).toHaveBeenCalledTimes(2);
});

it('rejects URL payloads and corrupt images on comparison and ignores a replaced image read', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: captures });
  await mount(api);
  let resolve!: (image: string) => void;
  api.cardQaScreenshot.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValueOnce('https://example.invalid');
  await click('compare');
  expect(node('.project-result-pair img')).toBeNull();
  expect(node('.project-result-frame [role=alert]')).toBeTruthy();
  await selectCapture('Vorher', 'qa-9');
  const image = node('.project-result-pair img')!;
  await act(async () => { image.dispatchEvent(new Event('error')); resolve(png); });
  expect(node('.project-result-pair img')).toBeNull();
  expect(document.querySelectorAll('.project-result-frame [role=alert]')).toHaveLength(2);
});

it('offers a local chat action for the focused card only, reads images on request and drops the open comparison on scope changes', async () => {
  const api = studio();
  const root = setup(api);
  const show = (id: string, project = projectId) => act(async () => {
    root.render(<CardCaptureCompare projectId={project} language="en" card={{ ...snapshot.cards[0]!, id }} />);
  });
  const reports = captures.map(row => ({ ...row, projectId, screenshotAvailable: true }));
  api.cardQaReports.mockResolvedValue([reports[0], { ...reports[1], cardId: 'another' },
    { ...reports[2], projectId: 'other' }, { ...reports[3], screenshotAvailable: false }]);
  await show(cardId);
  expect(document.querySelector('.project-result-compare')).toBeNull();
  api.cardQaReports.mockResolvedValue(reports);
  await show('another-card');
  await show(cardId);
  expect(api.cardQaScreenshot).not.toHaveBeenCalled();
  await act(async () => { document.querySelector<HTMLButtonElement>('.project-result-compare')!.click(); });
  expect(document.images).toHaveLength(2);
  expect(text()).toContain('Compare before and after');
  expect(text()).toContain('Before');
  await show(cardId, 'other');
  expect(document.body.textContent).toBe('');
  expect(api.cardQaReports).toHaveBeenCalledTimes(3);
});

it('reads only authorized team evidence and clears it when the member changes', async () => {
  const { api } = await mount(studio(), { remote, snapshot: null });
  expect(api.teamBoard).toHaveBeenCalledWith(remote);
  expect(text()).toContain('Als Teambasis übernommen');
  expect(text()).toContain('Import');
  expect(text()).toContain('e'.repeat(12));
  api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId }],
    member: { id: 'other', workspaceId: remote.workspaceId, revokedAt: null } });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(text()).not.toContain('Import');
  expect(node('[role=alert]')).toBeTruthy();
  expect(node('footer')).toBeNull();
  for (const call of [api.teamAgentSetup, api.cardDevEnvironment, api.projectChangelog, api.listProjectQaCaptures, api.cardQaScreenshot,
    api.projectStaticPreviewAvailability, api.projectStaticPreviewStatus, api.integrationQueue]) expect(call).not.toHaveBeenCalled();
});

it.each([['local', {}], ['team', { snapshot: null }]] as const)('leads to the web preview from the results of a %s project', async (kind, options) => {
  const { onBrowser } = await mount(studio(), kind === 'team' ? { ...options, remote } : options);
  const link = () => [...document.querySelectorAll('footer button')].find(item => item.textContent === 'Webvorschau') as HTMLElement | undefined;
  await act(async () => link()!.click()); expect(onBrowser).toHaveBeenCalledOnce();
});

it('drops a team response if the account loses access during the read', async () => {
  const api = studio();
  api.teamWorkspace.mockResolvedValueOnce({ projects: [{ id: projectId, canStartAgent: true }],
    member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } })
    .mockRejectedValueOnce(Error('Access denied'));
  await mount(api, { remote, snapshot: null });
  expect(api.teamWorkspace).toHaveBeenCalledTimes(2);
  expect(node('[role=alert]')).toBeTruthy();
  expect(text()).not.toContain('Import');
  expect(text()).not.toContain('e'.repeat(12));
});

it('hides the previous project immediately on a scope mismatch', async () => {
  const { render } = await mount();
  expect(text()).toContain('Import');
  await render({ projectId: 'other' });
  expect(text()).not.toContain('Import');
  expect(node('.project-result-static')).toBeNull();
});

it('shows a script without a website, image or Studio, separates agent claims from checks and links follow-up actions', async () => {
  const api = Object.assign(studio(), {
    resultModels: vi.fn().mockResolvedValue({ models: [], rejected: 0 }),
    resultStudioTargets: vi.fn(), resultWebsiteFrame: vi.fn(), openResultDirectory: vi.fn().mockResolvedValue(undefined),
  });
  api.projectStaticPreviewAvailability.mockResolvedValue({ head, available: false });
  api.projectChangelog.mockResolvedValue({ ...report,
    commits: [{ ...report.commits[0], files: [{ path: 'tools/import.py' }] }], integrationReceipts: [] });
  const item = { source: 'local', state: 'finished', projectId, cardId, id: 'item', sessionId: 'session', at,
    cardTitle: 'Import', label: 'Prozess beendet', agentName: 'Agent A', commit: head, report: 'Alle Tests bestanden.' } as const;
  Object.assign(api, { runResults: vi.fn(async () => [{ run: { id: 'session' }, commits: [], commitCount: 0, inProject: null }]) });
  const onWork = vi.fn();
  const { render, onCheck } = await mount(api, { onWork, items: [item],
    snapshot: { ...snapshot, sessions: [{ id: 'session', cardId, projectId, state: 'exited', worktreePath: 'worktree' }] } as ProjectSnapshot,
    feed: { evidence: [{ projectId, sessionId: 'session', cardId, gitResult: { git: { head }, files: ['tools/loader.py'] } }] } as Props['feed'],
  });
  await act(async () => node('.result-day-list')!.click());
  expect(node('.result-stage')?.textContent).toBe('Fertig gebaut, noch nicht im Projekt');
  expect(node('.result-overview')?.textContent).toContain('Agent A');
  expect(node('.result-overview')?.textContent).toContain('tools/loader.py');
  expect(node('.result-overview')?.textContent).toContain('Bericht des AgentenAlle Tests bestanden.');
  expect(node('.result-overview')?.textContent).toContain('Kein Prüfbeleg zum Lauf');
  expect(node('.result-preview-switch')?.textContent).toBe('KartenProjektstandAgentenPrüfungen');
  expect(text()).toContain('tools/import.py');
  expect(text()).not.toMatch(/Studio verbinden|index\.html|Im Git-Verlauf dieses Stands/);
  expect(api.resultWebsiteFrame).not.toHaveBeenCalled();
  expect(api.resultStudioTargets).not.toHaveBeenCalled();
  expect(node('.project-result-how')).toBeNull();
  await act(async () => node('.result-revise')!.click());
  expect(onWork).toHaveBeenCalledWith(item, 'revise');
  await click('directory');
  expect(api.openResultDirectory).toHaveBeenCalledWith(projectId);
  await render({ items: [{ ...item, qaReportId: 'qa', checks: 'QA mit Fehlern', checkFailed: true }] });
  expect(node('.result-overview')?.textContent).toContain('QA mit Fehlern');
  expect(node('.result-stage')?.textContent).toBe('Die Prüfung im Browser hat Fehler gefunden');
  await act(async () => node('.result-check')!.click());
  expect(onCheck).toHaveBeenCalledWith(cardId, 'qa');
});

it('shows mixed sources without assigning a project model or a different test snapshot to an agent', async () => {
  const api = Object.assign(studio(), {
    resultModels: vi.fn().mockResolvedValue({ models: [{ id: 'project:Knot.glb', source: 'project', revision: 'v1',
      name: 'Knot.glb', skipped: 0, data: { kind: 'glb', bytes: new Uint8Array() } }], rejected: 0 }),
  });
  api.projectChangelog.mockResolvedValue({ ...report, commits: [{ ...report.commits[0], files: [{ path: 'fix.ps1' }] }],
    integrationReceipts: [{ ...report.integrationReceipts[0], test: { matchesSnapshot: false, state: 'passed',
      exitCode: 0, scriptName: 'old-test' } }] });
  await mount(api);
  expect(node('.result-preview-switch')?.textContent).toBe('KartenProjektstand3D-ModelleAgentenPrüfungen');
  expect(text()).toContain('fix.ps1');
  expect(text()).toContain('Kein passender Testbeleg');
  expect(text()).not.toContain('old-test');
  expect(node('.result-studio-connect')).toBeNull();
  const model = node('.result-preview-stage')!;
  expect(model.closest<HTMLElement>('[role=tabpanel]')!.hidden).toBe(true);
  await tab('models');
  expect(model.isConnected && !model.closest<HTMLElement>('[role=tabpanel]')!.hidden).toBe(true);
});

it.each([['en', 'Open static preview'], ['fr', 'Ouvrir l’aperçu statique'], ['zh-CN', '打开静态预览'],
  ['ru', 'Открыть статический просмотр']] as const)('uses the %s interface language', async (language, label) => {
  await mount(studio(), { language });
  expect(node('.project-result-static')?.textContent).toContain(label);
});

it('shows a planning-only member the result page without asking for code evidence or a live view', async () => {
  const livePresentation = vi.fn();
  const api = Object.assign(studio(), { livePresentation, teamManagerCoordination: vi.fn(), teamJointOverview: vi.fn(), teamProjectMembers: vi.fn() });
  api.teamBoard.mockResolvedValue({ cards: cards.map(card => ({ ...card, coordination: { id: 'group', openQuestions: 0 } })),
    recentMemberRuns: [], observedAt: at });
  api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId, canStartAgent: false, canReadCode: false }],
    member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null, planningOnly: true } });
  api.reviewBaseHistory.mockRejectedValue(Error('Team action is not permitted for this project.'));
  await mount(api, { remote, snapshot: null });
  expect(node('[role=alert]')).toBeNull();
  expect(node('footer')).toBeTruthy();
  expect(text().split('Code-Belege sind bei „Nur Planung“ gesperrt').length).toBe(2);
  expect(node('.joint-trigger')).toBeNull();
  for (const call of [api.reviewBaseHistory, api.teamManagerCoordination, api.teamJointOverview, livePresentation]) expect(call).not.toHaveBeenCalled();
  api.teamWorkspace.mockResolvedValueOnce({ projects: [{ id: projectId, canStartAgent: false, canReadCode: false }],
    member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null, planningOnly: true } })
    .mockResolvedValue({ projects: [{ id: projectId, canStartAgent: false }],
      member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } });
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(node('[role=alert]')).toBeTruthy();
});
