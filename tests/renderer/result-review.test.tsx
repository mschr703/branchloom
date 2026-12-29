// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import { ResultOverview } from '../../src/renderer/components/ResultOverview';
import { countText, groupText, resultReviewText, stageText } from '../../src/renderer/components/result-review-language';
import { resultStage, type ResultFacts, type ResultStage } from '../../src/renderer/result-review';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardDiffPreview } from '../../src/shared/diff-review';
import type { IntegrationItem } from '../../src/shared/integration-queue';
import type { RunResult } from '../../src/shared/run-results';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';
import type { ProjectSnapshot, StudioApi } from '../../src/shared/types';
import type { RunGitChanges } from '../../src/shared/usage';

type Props = ComponentProps<typeof ResultOverview>;
const projectId = 'garden';
const base = 'a'.repeat(40), head = 'b'.repeat(40), target = 'c'.repeat(40);
const at = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute)).toISOString();
const changes = (more: Partial<RunGitChanges> = {}): RunGitChanges =>
  ({ base, head, open: false, files: 3, added: 40, removed: 6, uncounted: 0, mixed: false, keys: [], ...more });

describe('stage of a result', () => {
  const facts = (more: { item?: object; changes?: Partial<RunGitChanges> | null; inProject?: boolean | null; integration?: Partial<IntegrationItem>;
    card?: object; session?: object; team?: Partial<ResultFacts>; inGame?: true } = {}) => ({
    row: { item: { source: 'local', state: 'finished', cardId: 'card', at: at(5), ...more.item } },
    session: { startedAt: at(0), worktreePath: 'folder', ...more.session }, card: { ...more.card },
    result: { run: { changes: more.changes === null ? undefined : changes(more.changes) }, commits: [], commitCount: 0, inProject: more.inProject ?? null, inGame: more.inGame },
    integration: more.integration && { updatedAt: at(6), ...more.integration }, ...more.team,
  }) as unknown as ResultFacts;
  const team = { source: 'team' };

  it.each<[string, Parameters<typeof facts>[0], ResultStage]>([
    ['own folder with changes', {}, 'review'],
    ['a failed program, whatever it changed', { item: { state: 'attention' } }, 'failed'],
    ['ended at the usage limit, whatever it changed', { session: { limitWait: { ask: null } } }, 'stopped'],
    ['stopped by a person', { item: { state: 'stopped' } }, 'stopped'],
    ['no difference at the end', { changes: { files: 0 } }, 'unchanged'],
    ['no file changed, but the game in Roblox Studio', { changes: { files: 0 }, inGame: true }, 'game'],
    ['the game, on a card that was finished after the run', { changes: { files: 0 }, inGame: true, card: { completedAt: at(9) } }, 'closed'],
    ['broken off after it changed the game', { changes: { files: 0 }, inGame: true, item: { state: 'attention' } }, 'failed'],
    ['no Git record', { changes: null }, 'ended'],
    ['work right in the project folder', { session: { worktreePath: null } }, 'local'],
    ['its end is part of the project', { inProject: true }, 'adopted'],
    ['a recorded adoption after the run', { integration: { state: 'integrated' } }, 'adopted'],
    ['an adoption from before this run', { integration: { state: 'integrated', updatedAt: '2026-02-28T10:00:00.000Z' } }, 'review'],
    ['a prepared adoption', { integration: { state: 'ready' } }, 'ready'],
    ['a blocked adoption', { integration: { state: 'blocked' } }, 'blocked'],
    ['errors in the check', { item: { checkFailed: true } }, 'checkFailed'],
    ['errors in the check of adopted work', { item: { checkFailed: true }, inProject: true }, 'adopted'],
    ['card finished after the run', { card: { completedAt: at(9) } }, 'closed'],
    ['card finished before the run', { card: { completedAt: at(1) } }, 'review'],
    ['team run without a record', { item: team }, 'ended'],
    ['team run with a shared adoption', { item: team, team: { teamAdopted: true } }, 'adopted'],
    ['team run with a failed shared check', { item: team, team: { teamCheckFailed: true } }, 'checkFailed'],
  ])('%s', (_, input, stage) => expect(resultStage(facts(input))).toBe(stage));
});

it('has every text in five languages and counts in each of them', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    expect(stageText('review', language)).not.toBe('');
    expect(groupText('trouble', language)).not.toBe('');
    expect(resultReviewText(language)('view')).not.toBe('');
  }
  expect([1, 2].map(n => countText('files', n, 'de'))).toEqual(['1\u00a0Datei', '2\u00a0Dateien']);
  expect([1, 3, 5, 21].map(n => countText('commits', n, 'ru'))).toEqual(['1\u00a0коммит', '3\u00a0коммита', '5\u00a0коммитов', '21\u00a0коммит']);
});

const asList = 'All cards as a list';
const titles = ['Beds', 'Pump', 'Fence'];
function garden() {
  const cards = titles.map(title => ({ id: title, projectId, title, archivedAt: null }));
  const sessions = titles.map((id, i) => ({ id: 'run-' + id, projectId, cardId: id, agentId: 'agent', state: i === 1 ? 'failed' : 'exited', exitCode: i === 1 ? 1 : 0,
    startedAt: at(20 - i * 5), endedAt: at(22 - i * 5), worktreePath: 'folder-' + id }));
  const snapshot = { project: { id: projectId }, sessions, cards, agents: [{ id: 'agent', kind: 'claude' }] } as unknown as ProjectSnapshot;
  const evidence = sessions.map(({ id: sessionId, cardId }) => ({ projectId, cardId, sessionId, finalMessage: `## Done\n- ${cardId} is **ready**`,
    launch: { sessionId, agentKind: 'claude', mode: 'one-shot', agentName: 'Claude Code', git: { scope: 'card-worktree', head: base, dirty: false, checkedAt: at(5) } },
    gitResult: { git: { scope: 'card-worktree', head, dirty: false, checkedAt: at(22) }, files: [`src/${cardId}.ts`], fileCount: 3 } })) as unknown as SessionRunEvidence[];
  const results: RunResult[] = sessions.map(({ id, cardId, startedAt, endedAt }, i) => ({ inProject: i === 2, commitCount: 1, commits: [{ commit: head, subject: 'Add ' + cardId, at: at(21) }],
    run: { id, cardId, cardTitle: cardId, agentId: 'agent', state: 'exited', startedAt, endedAt, exitCode: 0, origin: 'direct', workflowId: null, workflowName: null,
      changes: changes(), time: { activeMs: 240_000, waitingMs: 0, questions: 0 }, reportedCost: 0.42,
      work: { commands: 12, fileChanges: 5, tools: 0, subagents: 0, cacheWriteTokens: null, partial: false } } }));
  return { snapshot, evidence, results };
}
const diff = (more: Partial<CardDiffPreview> = {}): CardDiffPreview => ({ cardId: 'Beds', scope: 'base', ignoreWhitespace: false, sourceHead: head, targetHead: target,
  targetBranch: 'main', baseHead: target, from: target, head: { commit: head, subject: 'Add Beds', at: at(21) }, fingerprint: 'f1', untracked: { count: 0, paths: [] },
  files: [{ path: 'src/Beds.ts', status: 'added', added: 1, removed: 0, binary: false, hidden: 0, lines: [{ kind: 'added', text: '+beds', oldLine: null, newLine: 1 }] }], ...more });
const item = (more: Partial<IntegrationItem> = {}) => ({ id: 1, projectId, cardId: 'Beds', sourceKind: 'local-run', targetBranch: 'main', sourceHead: head, targetHead: target,
  state: 'ready', reason: null, updatedAt: at(30), ...more }) as IntegrationItem;

async function mount(api: Partial<StudioApi> = {}, options: Partial<Props> = {}) {
  const { snapshot, evidence, results } = garden();
  const calls: string[] = [];
  const log = <T,>(name: string, value: T) => vi.fn(async () => { calls.push(name); return value; });
  const studio = {
    runResults: vi.fn(async () => results), previewCardDiff: vi.fn(async () => diff()), listReviewComments: vi.fn(async () => []),
    integrationQueue: vi.fn(async () => [] as IntegrationItem[]), enqueueIntegration: log('enqueue', item({ state: 'queued' })), prepareIntegration: log('prepare', item()),
    divergentIntegration: vi.fn(async () => null), withdrawIntegration: log('withdraw', undefined), releaseIntegration: log('release', true),
    integrationPolicy: vi.fn(async () => ({ projectId, mode: 'manual' as const, updatedAt: null })), integrationEvidence: vi.fn(async () => ({ configuredScript: null, test: null, review: null })),
    attestIntegrationReview: log('review', {}), approveIntegration: log('adopt', item({ state: 'integrated' })), runIntegrationTest: log('test', { state: 'passed' }), ...api,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const handlers = { onOpenCard: vi.fn(), onAdopted: vi.fn(), onWorktree: vi.fn() };
  await act(async () => root.render(<UiLanguageContext value="en"><ResultOverview projectId={projectId} snapshot={snapshot} language="en"
    items={agentRunReports(snapshot, 'en', evidence)} feed={{ evidence } as Props['feed']} {...handlers} {...options} /></UiLanguageContext>));
  const click = (label: string | RegExp) => act(async () => {
    const button = [...host.querySelectorAll('button')].filter(entry => !entry.closest('[hidden]')).find(entry => typeof label === 'string' ? entry.textContent === label : label.test(entry.textContent ?? ''));
    if (!button) throw Error('No button ' + label);
    button.click();
  });
  /** A question can be answered once there was time to read it. */
  const answer = async (label: string) => {
    await vi.waitFor(async () => { await act(async () => undefined); expect([...host.querySelectorAll('button')].find(entry => entry.textContent === label)?.disabled).toBe(false); });
    await click(label);
  };
  return { host, root, studio, calls, click, answer, results, ...handlers };
}
const bar = (host: HTMLElement) => host.querySelector<HTMLElement>('.adoption-bar')!;

it('sorts cards by what is left to do and shows the recorded numbers of the picked one', async () => {
  const { host, click } = await mount();
  await click(asList);
  const list = () => [...host.querySelectorAll('.result-item')].map(entry => entry.querySelector('.result-item-title')!.textContent);
  expect(list()).toEqual(titles);
  expect([...host.querySelectorAll('.result-filters button')].map(entry => entry.textContent)).toEqual(['All3', 'To review1', 'Not finished1', 'Done1']);
  const detail = host.querySelector('.result-detail')!;
  expect(detail.querySelector('h3')!.textContent).toBe('Beds');
  expect(detail.querySelector('.result-report h5')!.textContent).toBe('Done');
  expect(detail.querySelector('.result-report strong')!.textContent).toBe('ready');
  for (const text of ['Built, not in the project yet', 'Claude Code', '4 min', '$0.42 reported by the program', 'Add Beds', 'src/Beds.ts', '+40 −6', '12\u00a0commands', '5\u00a0file edits']) {
    expect(detail.textContent).toContain(text);
  }
  await click(/^Done1$/);
  expect(list()).toEqual(['Fence']);
  expect(host.querySelector('.result-stage')!.textContent).toBe('Adopted');
  expect([...host.querySelectorAll('.result-overview button')].some(entry => entry.textContent === 'Adopt')).toBe(false);
});

it('checks at once, shows the whole comparison and adopts only after a second answer', async () => {
  const { host, calls, click, answer, onAdopted, studio } = await mount();
  expect(calls).toEqual([]);
  await click('Adopt');
  expect(calls).toEqual(['enqueue', 'prepare']);
  expect(host.querySelector('.review-diff-file')).toBeTruthy();
  expect(bar(host).textContent).toContain('It then goes into the project now.');
  await answer('Reviewed, adopt now');
  expect(calls).toEqual(['enqueue', 'prepare', 'review', 'adopt']);
  expect(studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'Beds', confirm: true });
  expect(bar(host).textContent).toBe('Adopted into the project');
  expect(onAdopted).toHaveBeenCalledOnce();
});

it('does not reuse a cancelled adoption for the next visible result or when the original returns', async () => {
  const { snapshot, evidence, results } = garden();
  results[2]!.inProject = false;
  results[2]!.run.changes = changes({ head: base, open: true });
  const saveCardWork = vi.fn(async () => ({ saved: true, same: true, head }));
  const items = agentRunReports(snapshot, 'en', evidence).filter(entry => entry.cardId !== 'Pump');
  const view = await mount({ runResults: vi.fn(async () => results), saveCardWork,
    previewCardDiff: vi.fn(async (cardId: string) => diff({ cardId, open: cardId === 'Fence' })) }, { items });
  const refresh = (shown: Props['items']) => act(async () => view.root.render(<UiLanguageContext value="en">
    <ResultOverview projectId={projectId} snapshot={snapshot} language="en" items={shown}
      feed={{ evidence } as Props['feed']} onOpenCard={view.onOpenCard} />
  </UiLanguageContext>));
  await act(async () => view.host.querySelector<HTMLButtonElement>('[data-card="Beds"] .result-day-actions .primary-button')!.click());
  expect(view.studio.enqueueIntegration).toHaveBeenCalledExactlyOnceWith('Beds');
  await view.click('Cancel');
  expect(bar(view.host)).toBeNull();

  await refresh(items.filter(entry => entry.cardId === 'Fence'));
  expect(view.host.querySelector('.result-detail h3')?.textContent).toBe('Fence');
  expect(view.host.querySelector('.result-overview-actions')?.textContent).toContain('Adopt');
  expect(bar(view.host)).toBeNull();
  expect(saveCardWork).not.toHaveBeenCalled();
  await refresh(items);
  expect(view.host.querySelector('.result-detail h3')?.textContent).toBe('Beds');
  expect(bar(view.host)).toBeNull();
  expect(view.calls).toEqual(['enqueue', 'prepare', 'withdraw']);
});

it('offers the upload right below the adoption', async () => {
  const upload = { repositoryId: 'r1', on: false, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null };
  const gitUpload = vi.fn(async () => upload), { host, click, answer } = await mount({ gitUpload, onGitUpload: () => () => undefined });
  await click('Adopt');
  expect(gitUpload).not.toHaveBeenCalled();
  await answer('Reviewed, adopt now');
  await vi.waitFor(async () => { await act(async () => undefined); expect(host.querySelector('.result-adoption + .git-upload')?.textContent).toContain('github.com/mara/shop'); });
  expect(gitUpload).toHaveBeenCalledExactlyOnceWith({ projectId, look: true });
});

it.each([['part of the work', { scope: 'commit' as const }], ['hidden white space', { ignoreWhitespace: true, files: [{ ...diff().files[0]!, hidden: 2 }] }]])(
  'does not continue from %s', async (_, part) => {
    const { host, click, calls } = await mount({ previewCardDiff: vi.fn(async () => diff(part)) });
    await click('Adopt');
    expect(calls).toEqual([]);
    expect([...bar(host).querySelectorAll('button')].map(entry => entry.textContent)).toEqual(['Show everything', 'Cancel']);
  });

it('takes adopted work out of the project again right on the page', async () => {
  const { host, click, answer, studio, onAdopted } = await mount({ lookAtTakeBack: vi.fn(async () => ({ ...diff(), way: 'back' as const, token: 'one', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false })),
    takeBack: vi.fn(async () => ({ way: 'back' as const, branch: 'main', commit: target, column: 'Review' })) }, { queue: [item({ state: 'integrated' })] });
  await click(asList);
  expect(host.querySelector('.result-overview-actions')!.textContent).not.toContain('Adopt');
  await click('Take back');
  expect(host.textContent).toContain('Take it out of the project again?');
  await answer('Cancel');
  expect(host.querySelector('.take-back')).toBeNull();
  // The page closes on Escape only while the keyboard is still in it.
  expect(document.activeElement?.textContent).toBe('Take back');
  await click('Take back');
  expect(studio.takeBack).not.toHaveBeenCalled();
  await answer('Take back');
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: 'Beds', token: 'one', confirm: true });
  expect(bar(host).textContent).toContain('No longer in the projectThe card is back in “Review”.');
  expect(onAdopted).toHaveBeenCalledOnce();
  expect([...host.querySelectorAll('.result-detail button')].map(button => button.textContent)).not.toContain('Take back');
});

it('offers to take back only what was adopted here', async () => {
  const { host, click } = await mount({}, { queue: [item({ state: 'integrated' })] });
  await click(asList); await click(/^Pump/);
  expect(host.textContent).not.toContain('Take back');
  // It is in the history of Git, but this device did not bring it in.
  await click(/^Fence/);
  expect(host.textContent).not.toContain('Take back');
});

it('asks to look again when the work moved, and leaves no card in line after a cancel', async () => {
  const { host, calls, click } = await mount({ prepareIntegration: vi.fn(async () => item({ sourceHead: 'd'.repeat(40) })) });
  await click('Adopt');
  expect(bar(host).textContent).toContain('Something was added');
  // One main button at a time, and the keyboard stays with it.
  expect([...host.querySelectorAll('.result-overview .primary-button')].map(entry => entry.textContent)).toEqual(['Reviewed, continue']);
  expect(bar(host).contains(document.activeElement)).toBe(true);
  await click('Cancel');
  expect(document.activeElement?.textContent).toBe('Adopt');
  expect(bar(host)).toBeNull();
  expect(calls).toEqual(['enqueue', 'withdraw']);
});

it('gives the place in the queue back when the page is left without an answer', async () => {
  const left = await mount();
  await left.click('Adopt');
  act(() => left.root.unmount());
  expect(left.calls).toEqual(['enqueue', 'prepare', 'release']);

  // Left while Git still answers: the place is given back after the last step.
  let answer!: (value: IntegrationItem) => void;
  const slow = await mount({ prepareIntegration: vi.fn(() => new Promise<IntegrationItem>(resolve => { answer = resolve; })) });
  await slow.click('Adopt');
  act(() => slow.root.unmount());
  expect(slow.calls).toEqual(['enqueue']);
  await act(async () => answer(item()));
  expect(slow.calls).toEqual(['enqueue', 'release']);
});

it('leaves a place in the queue alone that was taken on the card, that is still needed there or that led to the adoption', async () => {
  const listed = await mount({ integrationQueue: vi.fn(async () => [item()]) });
  await listed.click('Adopt');
  act(() => listed.root.unmount());
  expect(listed.calls).toEqual(['prepare']);

  const blocked = await mount({ prepareIntegration: vi.fn(async () => item({ state: 'blocked', reason: 'The latest saved browser QA report failed.' })) });
  await blocked.click('Adopt');
  await blocked.click('Continue on the card');
  expect(blocked.onWorktree).toHaveBeenCalled();
  act(() => blocked.root.unmount());
  expect(blocked.calls).toEqual(['enqueue']);

  const adopted = await mount();
  await adopted.click('Adopt');
  await adopted.answer('Reviewed, adopt now');
  act(() => adopted.root.unmount());
  expect(adopted.calls).toEqual(['enqueue', 'prepare', 'review', 'adopt']);
});

it('leads to the card without a text when a new run has to be prepared there', async () => {
  const { host, click, onWorktree } = await mount({ prepareIntegration: vi.fn(async () => item({ state: 'blocked', reason: 'The latest card run is no longer a successful worktree run.' })) });
  await click('Adopt');
  expect(bar(host).querySelector('[role=alert]')).toBeTruthy();
  await click('Continue on the card');
  expect(onWorktree).toHaveBeenCalledWith('Beds', undefined);
});

const diverged = 'Branches sind auseinander gelaufen; nur Fast-Forward ist erlaubt.';
const joined = { cardId: 'Beds', path: '/synthetic/integration-1', branch: 'integration-1', originalSourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40), resultHead: 'c'.repeat(40), conflicts: [], state: 'ready' as const, reason: null };

it('joins a card that ran beside others, tests the result and asks once', async () => {
  let attempt: typeof joined | null = null, passed = false;
  const { host, click, answer, calls, onAdopted } = await mount({
    integrationQueue: vi.fn(async () => calls.includes('enqueue') ? [item()] : []),
    divergentIntegration: vi.fn(async () => attempt), joinDivergentIntegration: vi.fn(async () => attempt = joined),
    divergentIntegrationDiff: vi.fn(async () => ({ files: 1, hidden: [], diff: 'diff --git a/src/Beds.ts b/src/Beds.ts\n@@ -1 +1 @@\n+both together\n' })),
    prepareIntegration: vi.fn(async () => item(attempt ? { sourceHead: attempt.resultHead } : { state: 'blocked', reason: diverged })),
    integrationEvidence: vi.fn(async () => ({ configuredScript: 'check', review: null, test: passed ? { state: 'passed', current: true } : null })) as never,
    runIntegrationTest: vi.fn(async () => { passed = true; return { state: 'passed', current: true }; }) as never,
  });
  await click('Adopt');
  expect(host.querySelector('.adoption-merge')!.textContent).toContain('+both together');
  // One comparison, and it is the one the answer is about.
  expect(host.querySelector('.review-diff')).toBeNull();
  await answer('Reviewed, adopt now');
  expect(onAdopted).toHaveBeenCalledOnce();
  expect(calls).toEqual(['enqueue', 'review', 'adopt']);
});

it('names a conflict and leads to the card with a draft for its agent', async () => {
  const conflict = { ...joined, resultHead: null, state: 'merging' as const, conflicts: ['src/Beds.ts'], reason: 'Resolve the listed conflicts, then stage and commit in this integration worktree.' };
  let attempt: typeof conflict | null = null;
  const { host, click, answer, calls, onWorktree } = await mount({
    integrationQueue: vi.fn(async () => calls.includes('enqueue') ? [item({ state: 'blocked' })] : []),
    divergentIntegration: vi.fn(async () => attempt), joinDivergentIntegration: vi.fn(async () => attempt = conflict),
    prepareIntegration: vi.fn(async () => item({ state: 'blocked', reason: attempt?.reason ?? diverged })),
    startCardMerge: vi.fn(async () => { calls.push('begin'); return { branch: 'main', open: ['src/Beds.ts'], whole: [], worked: false }; }),
  });
  await click('Adopt');
  expect(bar(host).textContent).toContain('This card and the project change the same places.');
  expect(host.querySelector('.adoption-more')!.textContent).toContain('src/Beds.ts');
  expect(onWorktree).not.toHaveBeenCalled();
  await answer('Let the agent resolve it');
  expect(calls).toEqual(['enqueue', 'begin']);
  expect(onWorktree).toHaveBeenCalledExactlyOnceWith('Beds', expect.stringContaining('the same places in these files: src/Beds.ts.'));
});

it('runs the required test by itself and stops at a failed one', async () => {
  let state: 'failed' | 'passed' = 'failed', ran = false;
  const { host, click, answer, calls } = await mount({
    integrationQueue: vi.fn(async () => ran ? [item()] : []),
    integrationEvidence: vi.fn(async () => ({ configuredScript: 'check', review: null, test: ran ? { state, current: true } : null })) as never,
    runIntegrationTest: vi.fn(async () => { ran = true; return { state, current: true, outputTail: 'line of output' }; }) as never,
  });
  await click('Adopt');
  expect(bar(host).textContent).toContain('The test did not pass');
  state = 'passed';
  await answer('Run the test again');
  expect(bar(host).dataset.step).toBe('confirm');
  expect(calls).toEqual(['enqueue', 'prepare']);
});

it('compares adopted work from the history of Git and says when it is gone', async () => {
  const previewRunDiff = vi.fn(async () => ({ ...diff(), sessionId: 'run-Fence', open: true, mixed: false }));
  const { host, click, studio } = await mount({ previewRunDiff });
  await click(asList);
  await click(/^Fence/);
  await click('View changes');
  expect(previewRunDiff).toHaveBeenCalledWith({ projectId, sessionId: 'run-Fence', ignoreWhitespace: false });
  expect(studio.previewCardDiff).not.toHaveBeenCalled();
  expect(host.querySelector('.review-diff-warning')!.textContent).toContain('More changes were open');
  previewRunDiff.mockResolvedValue(null as never);
  await click(/Aktualisieren|Refresh/);
  expect(host.textContent).toContain('Git no longer finds the commits of this run.');
});

it('adopts work without a commit with the same two clicks', async () => {
  const { results } = garden();
  results[0]!.run.changes = changes({ head: base, open: true });
  const calls: string[] = [];
  const saveCardWork = vi.fn(async () => { calls.push('save'); return { saved: true, same: true, head }; });
  const view = await mount({ runResults: vi.fn(async () => results), previewCardDiff: vi.fn(async () => diff({ sourceHead: target, open: true })), saveCardWork,
    enqueueIntegration: vi.fn(async () => { calls.push('enqueue'); return item({ state: 'queued' }); }) });
  const detail = () => view.host.querySelector('.result-detail')!.textContent;
  await view.click('Take a look');
  expect(detail()).not.toContain('Not committed yet');
  await view.click('Adopt');
  expect(saveCardWork).toHaveBeenCalledExactlyOnceWith({ cardId: 'Beds', fingerprint: 'f1' });
  expect(calls).toEqual(['save', 'enqueue']);
  await view.answer('Reviewed, adopt now');
  expect(view.calls).toEqual(['prepare', 'review', 'adopt']);
});

it('says that work has no commit yet where it cannot be adopted', async () => {
  const { results } = garden();
  results[1]!.run.changes = changes({ head: base, open: true });
  const { host, click } = await mount({ runResults: vi.fn(async () => results) });
  await click(asList);
  await click(/^Pump/);
  expect(host.querySelector('.result-detail')!.textContent).toContain('Not committed yet');
  expect([...host.querySelectorAll('.result-overview button')].map(entry => entry.textContent)).not.toContain('Adopt');
});

it('moves between results with the arrow keys and says when there are none', async () => {
  const { host, click } = await mount();
  await click(asList);
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('.result-item')];
  buttons[0]!.focus();
  await act(async () => { buttons[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  expect(document.activeElement).toBe(buttons[1]);
  const empty = await mount({}, { items: [] });
  expect(empty.host.textContent).toContain('No results yet.');
});
