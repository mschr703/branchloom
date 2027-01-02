// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import { ResultOverview } from '../../src/renderer/components/ResultOverview';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';

type Props = ComponentProps<typeof ResultOverview>;
const projectId = 'project', cardId = 'card';
const at = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute)).toISOString();
const git = (digit: string, minute: number) => ({
  scope: 'card-worktree' as const, dirty: false, head: digit.repeat(40), checkedAt: at(minute),
});

function local() {
  const sessions = ['first', 'earlier', 'latest'].map((id, i) => ({
    id, projectId, cardId, agentId: 'agent', state: 'exited', exitCode: 0, output: 'PRIVATE LOG',
    startedAt: at(i * 5), endedAt: at(i * 5 + 2), worktreePath: 'worktree',
  }));
  const snapshot = { project: { id: projectId }, sessions, cards: [{ id: cardId, projectId, title: 'Map' }],
    agents: [] } as ProjectSnapshot;
  const evidence = sessions.map(({ id: sessionId, startedAt, endedAt }, i) => ({
    projectId, cardId, sessionId, finalMessage: sessionId + ' answer',
    launch: { sessionId, agentKind: 'codex', mode: 'one-shot', agentName: sessionId, git: git('a', i * 5) },
    gitResult: { git: git(String(i + 1), i * 5 + 2), truncated: false, preexistingChanges: false,
      fileCount: 2, files: [sessionId + '.ts', 'shared.ts'] },
    linkedQa: [{ startedAt, endedAt, linkedAt: endedAt, reportId: sessionId + '-qa', status: i === 1 ? 'failed' : 'passed' }],
  })) as SessionRunEvidence[];
  const props = () => ({ snapshot, items: agentRunReports(snapshot, 'en', evidence), feed: { evidence } as Props['feed'] });
  return { snapshot, evidence, props };
}

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {});
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
  const check = vi.fn();
  const render = (props: Partial<Props>) => act(async () => {
    root.render(<ResultOverview projectId={projectId} snapshot={null} language="en" items={[]}
      onOpenCard={vi.fn()} onCheck={check} {...props} />);
  });
  /** Behind the day in plain words is the list, with the newest card already open. */
  const list = () => act(async () => host.querySelector<HTMLButtonElement>('.result-day-list')!.click());
  return { render, host, check, list };
}

it('reads only the selected model on demand and ignores cancelled, late or unrelated snapshots', async () => {
  const { render, host, list } = setup();
  const { props, evidence } = local();
  const resultModels = vi.fn(), previewCardDiff = vi.fn(), approveIntegration = vi.fn(), onWork = vi.fn();
  vi.stubGlobal('studio', { resultModels, previewCardDiff, approveIntegration });
  evidence[2]!.linkedQa = [];
  evidence[2]!.gitResult!.files = ['Back/desk.html', 'New/frame.json', 'mesh.glb'];
  evidence[2]!.gitResult!.fileCount = 3;
  await render({ ...props(), onWork });
  await list();
  const select = host.querySelector<HTMLSelectElement>('.result-draft select')!;
  const toggle = host.querySelector<HTMLButtonElement>('.result-draft button')!;
  expect(select.value).toBe('mesh.glb');
  expect(toggle.textContent).toBe('3D preview');
  await act(async () => {
    select.value = 'Back/desk.html';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(toggle.textContent).toBe('Check for 3D data');
  expect(resultModels).not.toHaveBeenCalled();
  let resolve!: (value: unknown) => void;
  resultModels.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await act(async () => toggle.click());
  expect(resultModels).toHaveBeenCalledExactlyOnceWith({ projectId, draft: { cardId, runId: 'latest', file: 'Back/desk.html' } });
  await act(async () => {
    select.value = 'New/frame.json';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    resolve({ models: [], rejected: 0 });
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.textContent).toBe('Check for 3D data');
  expect(host.querySelector('.result-draft [role="alert"]')).toBeNull();
  resultModels.mockResolvedValueOnce({ models: [{ source: 'project', draftFile: 'Back/desk.html' }], rejected: 0 });
  await act(async () => toggle.click());
  expect(resultModels).toHaveBeenLastCalledWith({ projectId, draft: { cardId, runId: 'latest', file: 'New/frame.json' } });
  expect(host.querySelector('.result-draft [role="alert"]')).not.toBeNull();
  expect(host.querySelector('iframe, script, a[href], canvas')).toBeNull();
  expect(onWork).not.toHaveBeenCalled();
  expect(approveIntegration).not.toHaveBeenCalled();
  expect(previewCardDiff).not.toHaveBeenCalled();
});

it('shows the author’s model after a separate review and explains truncated file lists', async () => {
  const { render, host, list } = setup();
  const { props, evidence, snapshot } = local();
  const resultModels = vi.fn().mockResolvedValue({ models: [], rejected: 0 });
  vi.stubGlobal('studio', { resultModels, previewCardDiff: vi.fn() });
  snapshot.sessions[2]!.review = { head: '2'.repeat(40), verdict: 'released' };
  const author = evidence[1]!;
  author.linkedQa = [];
  author.gitResult!.fileCount = 9;
  author.gitResult!.truncated = true;
  author.gitResult!.files = ['object.gltf', ...Array.from({ length: 7 }, (_, i) => i + '.txt')];
  await render(props());
  await list();
  expect(host.textContent).toContain('only the first eight files');
  await act(async () => host.querySelector<HTMLButtonElement>('.result-draft-model button')!.click());
  expect(resultModels).toHaveBeenCalledExactlyOnceWith({ projectId, draft: { cardId, runId: 'earlier', file: 'object.gltf' } });
});

it('shows the current draft files only on request, without starting an adoption, test or agent', async () => {
  const { render, host, list } = setup();
  const { props, evidence } = local();
  document.body.appendChild(host);
  onTestFinished(() => host.remove());
  const preference = localStorage.getItem('branchloom:result-details');
  const onWork = vi.fn(), onWorktree = vi.fn(), onPreview = vi.fn();
  const previewCardDiff = vi.fn().mockResolvedValue(null);
  const approveIntegration = vi.fn(), runIntegrationTest = vi.fn();
  vi.stubGlobal('studio', { previewCardDiff, approveIntegration, runIntegrationTest,
    listReviewComments: vi.fn().mockResolvedValue([]), reviewRules: vi.fn().mockResolvedValue([]) });
  evidence[2]!.linkedQa = [];
  evidence[2]!.gitResult!.files = ['Character/Actor.luau', 'Character/Preview.html'];
  await render({ ...props(), onWork, onWorktree, onPreview, previews: new Set(['other']) });
  await list();
  const hint = host.querySelector('.result-draft')!;
  expect(hint?.textContent).toContain('No preview');
  const files = hint.querySelector<HTMLButtonElement>('button')!;
  expect(files.textContent).toContain('View files');
  expect(previewCardDiff).not.toHaveBeenCalled();
  await act(async () => files.click());
  expect(previewCardDiff).toHaveBeenCalledExactlyOnceWith(cardId, expect.objectContaining({ scope: 'base' }));
  expect(host.querySelector<HTMLDetailsElement>('.result-technical')!.open).toBe(true);
  expect(document.activeElement).toBe(host.querySelector('.result-compare'));
  expect(document.activeElement?.textContent).toBe('Hide comparison');
  expect(localStorage.getItem('branchloom:result-details')).toBe(preference);
  expect(host.querySelector('.result-file-names')?.textContent).toContain('Character/Preview.html');
  expect(host.querySelector('iframe, script, a[href]')).toBeNull();
  expect(onWork).not.toHaveBeenCalled();
  await act(async () => hint.querySelectorAll('button')[1]!.click());
  expect(onWork).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId, sessionId: 'latest' }), 'try');
  for (const action of [onWorktree, onPreview, approveIntegration, runIntegrationTest]) expect(action).not.toHaveBeenCalled();
});

it('keeps the existing live preview and avoids offering an unavailable chat or a past checkout', async () => {
  const { render, host, list } = setup();
  const { props, evidence, snapshot } = local();
  vi.stubGlobal('studio', { previewCardDiff: vi.fn() });
  const onPreview = vi.fn();
  evidence[2]!.linkedQa = [];
  await render({ ...props(), onPreview, previews: new Set([cardId]) });
  await list();
  expect(host.querySelector('.result-draft')).toBeNull();
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Open preview')!.click());
  expect(onPreview).toHaveBeenCalledExactlyOnceWith(cardId);
  await render(props());
  expect(host.querySelectorAll('.result-draft button')).toHaveLength(1);
  snapshot.sessions[2]!.worktreePath = null;
  await render(props());
  expect(host.querySelector('.result-draft')).toBeNull();
});

it('compares the nearest earlier run, distinguishes file lists from content, and opens the right QA report', async () => {
  const { render, host, check, list } = setup();
  const { props, evidence } = local();
  await render(props());
  await list();
  const earlier = host.querySelector<HTMLDetailsElement>('.result-run-comparison')!;
  expect(earlier.open).toBe(false);
  await act(async () => earlier.querySelector('summary')!.click());
  expect(earlier.open).toBe(true);
  expect(earlier.querySelector('time')?.dateTime).toBe(at(7));
  expect(earlier.textContent).toContain('earlier answer');
  expect(earlier.textContent).toContain('1 with errors');
  expect(earlier.textContent).toContain('a'.repeat(12));
  expect(earlier.textContent).toContain('2'.repeat(12));
  expect(earlier.textContent).toContain('Latest run onlylatest.ts');
  expect(earlier.textContent).toContain('Earlier run onlyearlier.ts');
  expect(earlier.textContent).not.toMatch(/first|shared.ts|PRIVATE LOG|without recorded errors/);
  await act(async () => earlier.querySelector('button')!.click());
  expect(check).toHaveBeenLastCalledWith(cardId, 'earlier-qa');
  await act(async () => host.querySelector<HTMLButtonElement>('.result-check')!.click());
  expect(check).toHaveBeenLastCalledWith(cardId, 'latest-qa');
  evidence[1]!.gitResult!.files = ['shared.ts', 'latest.ts'];
  await render(props());
  expect(earlier.textContent).toContain('Both file lists match.');
  expect(earlier.textContent).not.toContain('run only');
});

it.each(['truncated', 'different start', 'other checkout', 'missing receipt'])(
  'keeps records separate without comparable Git evidence (%s)', async reason => {
    const { render, host, list } = setup();
    const { props, evidence, snapshot } = local();
    const prior = evidence[1]!;
    if (reason === 'truncated') Object.assign(prior.gitResult!, { truncated: true, fileCount: 17 });
    if (reason === 'different start') prior.launch!.git = git('b', 5);
    if (reason === 'other checkout') snapshot.sessions[1]!.worktreePath = 'different';
    if (reason === 'missing receipt') prior.cardId = 'wrong';
    await render(props());
    await list();
    const earlier = host.querySelector('.result-run-comparison')!;
    expect(earlier.textContent).not.toMatch(/File differences from|run only|Both file lists/);
    if (reason === 'missing receipt') {
      expect(earlier.textContent).not.toMatch(/earlier.ts|earlier answer|1 with errors/);
      // Nobody looked for a test of an earlier run, so the page does not claim that there is none.
      expect(earlier.textContent).not.toContain('No check recorded');
    } else {
      expect(earlier.textContent).toContain('earlier.ts');
      expect(earlier.textContent).toContain('1 with errors');
      if (reason === 'truncated') expect(earlier.textContent).toContain('+15');
    }
  });

it('separates sources, filters hidden runs and uses only checks shared for each team run', async () => {
  const { render, host, list } = setup();
  const data = local().props();
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'member' };
  const items = ['prior', 'current'].map((runId, i) => ({
    id: 'team:' + runId, source: 'team' as const, runId, projectId, cardId, agentName: runId,
    cardTitle: 'Map', at: at(15 + i), superseded: i === 0, state: 'finished' as const, label: 'Done',
    report: 'NOT SHARED', checks: 'LOCAL CHECK', qaReportId: 'other',
  }));
  const options = {
    remote, items: [...data.items, ...items], snapshot: data.snapshot,
    feed: { ...data.feed, pulse: { team: remote } } as Props['feed'],
    teamHistory: { scope: remote, resultCards: [{ id: cardId, title: 'Map' }],
      entries: ['prior', 'current', 'unrelated'].map(runId => ({
        title: runId + ' check', commit: 'e'.repeat(40), links: [{ cardId, runId }],
      })) } as Props['teamHistory'],
  };
  await render(options);
  await list();
  const earlier = host.querySelector('.result-run-comparison')!;
  expect(earlier.textContent).toContain('prior check');
  expect(earlier.textContent).not.toContain('current check');
  expect(host.textContent).toContain('current check');
  expect(host.textContent).not.toMatch(/answer|\.ts|unrelated|NOT SHARED|LOCAL CHECK/);
  await render({ ...options, items: [{ ...items[0]!, canOpenCard: false }, items[1]!] });
  expect(host.querySelector('.result-run-comparison')).toBeNull();
  await render({ ...options, teamHistory: { ...options.teamHistory!, scope: { ...remote, workspaceId: 'other' } } });
  expect(host.textContent).toBe('');
  await render({ ...options, remote: { ...remote, expectedMemberId: 'other' } });
  expect(host.textContent).toBe('');
});

/** A finished run of a member as the results page of a shared project shows it. */
function shared(answer: () => Promise<unknown>, personId?: string) {
  const { render, host, list } = setup();
  const teamRunHandoff = vi.fn(answer);
  vi.stubGlobal('studio', { teamRunHandoff });
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'member' };
  const items = [{ id: 'team:run', personId, source: 'team' as const, runId: 'run', projectId, cardId, agentName: 'Nino', cardTitle: 'Map', at: at(1), state: 'finished' as const, label: 'Done' }];
  const show = (revision = 4) => render({ remote, items, language: 'de', feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'],
    teamHistory: { scope: remote, resultCards: [{ id: cardId, title: 'Map', revision }], entries: [] as unknown[] } as Props['teamHistory'] });
  return { host, show, list, teamRunHandoff };
}
const handoff = { runId: 'run', startedAt: at(0), endedAt: at(1), finished: true, edited: false,
  notes: { new: 'Die Karte hat jetzt Farben.', use: 'Farben stehen in colors.ts.', checked: 'Alle Tests laufen.', open: 'Nichts.' },
  git: { head: 'a'.repeat(40), committed: true, dirty: false, files: ['colors.ts'], fileCount: 1 } };

it.each(['member', 'colleague'])('limits draft previews to the current team member for %s', async personId => {
  const { host, show, list } = shared(async () => ({ ...handoff,
    git: { ...handoff.git, files: ['Decor/lamp.glb'] } }), personId);
  const resultModels = vi.fn().mockRejectedValue(new Error('Source changed'));
  window.studio.resultModels = resultModels;
  await show();
  await list();
  const button = host.querySelector<HTMLButtonElement>('.result-draft-model button');
  expect(!!button).toBe(personId === 'member');
  expect(resultModels).not.toHaveBeenCalled();
  if (button) {
    await act(async () => button.click());
    expect(resultModels).toHaveBeenCalledExactlyOnceWith({ projectId,
      remote: { workspaceId: 'space', projectId, expectedMemberId: 'member' },
      draft: { cardId, runId: 'run', file: 'Decor/lamp.glb' } });
    expect(host.querySelector('.result-draft-model [role="alert"]')).not.toBeNull();
  }
});

it('shows the report of a team run with its four texts, the same that the card shows', async () => {
  const { host, show, list, teamRunHandoff } = shared(async () => handoff);
  await show();
  await list();
  expect(teamRunHandoff).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'space', projectId, expectedMemberId: 'member', cardId, expectedRevision: 4 });
  for (const text of Object.values(handoff.notes)) expect(host.textContent).toContain(text);
  expect(host.textContent).toContain('colors.ts');
  expect(host.textContent).not.toContain('kein Bericht');
});

it('never shows the report of another run and does not claim that none was saved', async () => {
  const { host, show, list } = shared(async () => ({ ...handoff, runId: 'other' }));
  await show();
  await list();
  expect(host.textContent).toContain('Zu diesem Lauf ist hier kein Bericht zu sehen.');
  expect(host.textContent).not.toMatch(/Farben|gespeichert/);
});

it('says who may read reports instead of calling them missing', async () => {
  const { host, show, list } = shared(async () => { throw Error('Team action is not permitted.'); });
  await show();
  await list();
  expect(host.textContent).toContain('Berichte lesen nur Mitglieder, die in diesem Projekt Agenten starten dürfen.');
});

it('reads the report again after the card has changed', async () => {
  let known = 5;
  const { host, show, list } = shared(async () => { if (known !== 4) throw Error('Card changed. Reload before applying this team action.'); return handoff; });
  await show(3);
  await list();
  expect(host.textContent).toContain('kein Bericht zu sehen');
  known = 4;
  await show(4);
  expect(host.textContent).toContain('Die Karte hat jetzt Farben.');
});

it('offers finished work as a building block, but not work that still waits for the person', async () => {
  const { render, host, list } = setup(), { props, snapshot } = local();
  const collectBlock = vi.fn(async (_: unknown) => null), offer = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Save as building block');
  await render(props()); await list(); expect(offer()).toBeUndefined();
  Object.assign(window.studio, { buildingBlocks: vi.fn(), collectBlock });
  await render(props()); expect(offer()).toBeUndefined();
  Object.assign(snapshot.cards[0]!, { completedAt: at(20) });
  await render({ ...props(), projectName: 'Garden' });
  const proto = HTMLDialogElement.prototype as { showModal?: unknown; close?: unknown }; proto.showModal ??= () => undefined; proto.close ??= () => undefined;
  await act(async () => offer()!.click());
  expect(collectBlock).toHaveBeenCalledExactlyOnceWith({ action: 'open', place: { projectId }, cardId, title: 'Map', project: 'Garden' });
});
