// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { CardChanges } from '../../src/renderer/components/CardChanges';
import { ResultAdoption } from '../../src/renderer/components/ResultChanges';
import { mergeLines } from '../../src/renderer/components/AdoptionBar';
import { adoptionText, requirementLine } from '../../src/renderer/components/adoption-language';
import { NOT_TAKEN_BACK, NOT_WRITTEN, OPEN_OVERLAP } from '../../src/main/open-project-files';
import { coreFailure } from '../../src/renderer/phrase-book';
import { SharedProject } from '../../src/renderer/shared-project';
import { obstacleOf } from '../../src/renderer/use-adoption';
import type { CardDiffPreview, CardMerge } from '../../src/shared/diff-review';
import type { DivergentIntegration, JoinedChange, LeftIntegration } from '../../src/shared/divergent-integration';
import type { AgentReviewAnswer, ChangedRequirement, LastRunDoubt, RequirementChanges, UntestedResult } from '../../src/shared/integration-evidence';
import type { IntegrationItem, SaveCardWork, SavedCardWork } from '../../src/shared/integration-queue';
import type { TakeBackLook } from '../../src/shared/take-back';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const source = 'a'.repeat(40), target = 'b'.repeat(40), merged = 'c'.repeat(40);
const now = '2026-11-26T00:00:00.000Z';
const card = (id: string, title: string): Card => ({ id, projectId: 'project', columnId: 'todo', title, description: '', priority: 'none', labels: [], position: 0,
  createdAt: now, updatedAt: now, archivedAt: null });
const cards = [card('card', 'Beds'), card('first', 'Pump')];
const diff = (more: Partial<CardDiffPreview> = {}): CardDiffPreview => ({ cardId: 'card', scope: 'base', ignoreWhitespace: false, sourceHead: source, targetHead: target,
  targetBranch: 'main', baseHead: target, from: target, head: { commit: source, subject: 'Add beds', at: now }, fingerprint: 'f1', open: false, untracked: { count: 0, paths: [] },
  files: [{ path: 'src/beds.ts', status: 'added', added: 1, removed: 0, binary: false, hidden: 0, lines: [{ kind: 'added', text: '+beds', oldLine: null, newLine: 1 }] }], ...more });
const row = (more: Partial<IntegrationItem> = {}) => ({ id: 5, projectId: 'project', cardId: 'card', sourceKind: 'local-run', transferId: null, targetBranch: 'main',
  sourceHead: source, targetHead: target, cardFingerprint: 'x', state: 'queued', reason: null, createdAt: now, updatedAt: now, integratedHead: null, approvalMode: null, ...more }) as IntegrationItem;
const attempt = (more: Partial<DivergentIntegration> = {}): DivergentIntegration => ({ cardId: 'card', path: '/synthetic/integration-5-card', branch: 'branchloom/integration-5-card',
  originalSourceHead: source, targetHead: target, resultHead: null, conflicts: [], state: 'merging', reason: null, ...more });
const diverged = 'Branches sind auseinander gelaufen; nur Fast-Forward ist erlaubt.';

/** Stands in for the main process: the same order of steps, with a record of every one that writes. */
async function mount(world: { queue?: IntegrationItem[]; shown?: CardDiffPreview | null; script?: string | null; untested?: UntestedResult; lastRun?: LastRunDoubt; agentReview?: AgentReviewAnswer; requirements?: RequirementChanges; openFiles?: true; tests?: ('passed' | 'failed')[]; blocked?: string | null;
  automatic?: boolean; merge?: DivergentIntegration | null; joined?: Partial<DivergentIntegration>; begun?: Partial<CardMerge>; api?: object; running?: boolean; goOn?: boolean; shared?: boolean } = {}) {
  let queue = world.queue ?? [], script = world.script ?? null, passed: string | null = null, merge = world.merge ?? null, id = 5, mode = world.automatic ? 'automatic' : 'manual';
  const state = { shown: world.shown === undefined ? diff() : world.shown, blocked: world.blocked ?? null, requirements: world.requirements, automatic: false, reviewed: false, head: undefined as string | undefined };
  const calls: string[] = [];
  const own = () => queue.find(item => item.cardId === 'card')!;
  const set = (more: Partial<IntegrationItem>) => { queue = queue.map(item => item.cardId === 'card' ? { ...item, ...more } : item); return { ...own() }; };
  const act1 = <A extends unknown[], T>(name: string, work: (...args: A) => T) => vi.fn(async (...args: A) => { calls.push(name); return work(...args); });
  const studio = {
    previewCardDiff: vi.fn(async () => state.shown), listReviewComments: vi.fn(async () => []),
    integrationQueue: vi.fn(async () => queue.map(item => ({ ...item }))),
    integrationPolicy: vi.fn(async () => ({ projectId: 'project', mode, updatedAt: null })),
    integrationEvidence: vi.fn(async () => ({ configuredScript: script, ...(!script && world.untested && { untested: world.untested }), ...(world.lastRun && { lastRun: world.lastRun }), ...(world.agentReview && { agentReview: world.agentReview }), ...(state.requirements && { requirements: state.requirements }), ...(world.openFiles && { openFiles: true }), review: state.reviewed ? { current: true } : null,
      test: passed ? { current: true, state: passed, outputTail: 'line of output' } : null })),
    divergentIntegration: vi.fn(async () => queue.length ? merge : null),
    divergentIntegrationDiff: vi.fn(async (): Promise<JoinedChange> => ({ files: 1, hidden: [], diff: 'diff --git a/src/beds.ts b/src/beds.ts\nindex 1..2\n--- a/src/beds.ts\n+++ b/src/beds.ts\n@@ -1 +1 @@\n--- old\n+merged beds' })),
    saveCardWork: act1('save', (_input: SaveCardWork): SavedCardWork => ({ saved: true, same: true, head: state.head = 'd'.repeat(40) })),
    enqueueIntegration: act1('enqueue', () => { queue = [...queue.filter(item => item.cardId !== 'card'), row({ id: ++id })]; return { ...own() }; }),
    releaseIntegration: vi.fn(async () => true),
    withdrawIntegration: act1('withdraw', (cardId: string) => { queue = queue.filter(item => item.cardId !== cardId); if (cardId === 'card') { merge = null; passed = null; } }),
    prepareIntegration: act1('prepare', () => merge ? set(merge.state === 'ready' ? { state: 'ready', reason: null, sourceHead: merged } : { state: 'blocked', reason: merge.reason })
      : set(state.blocked ? { state: 'blocked', reason: state.blocked } : { state: 'ready', reason: null, sourceHead: state.head ?? state.shown!.sourceHead, targetHead: state.shown!.targetHead })),
    runIntegrationTest: act1('test', () => { passed = world.tests?.shift() ?? 'passed'; return { current: true, state: passed, outputTail: 'line of output' }; }),
    stopIntegrationTest: act1('stop', (_cardId: string) => undefined),
    setIntegrationTestScript: act1('script', ({ scriptName }: { scriptName: string }) => { script = scriptName || null; }),
    setIntegrationPolicy: act1('policy', (input: { mode: string }) => { mode = input.mode; }),
    attestIntegrationReview: act1('review', () => { state.reviewed = true; }), approveIntegration: act1('adopt', () => set({ state: 'integrated' })),
    joinDivergentIntegration: act1('join', () => merge = attempt({ state: 'ready', resultHead: merged, ...world.joined })),
    openDivergentIntegration: act1('folder', () => undefined),
    startCardMerge: act1('begin', (_input: { cardId: string }): CardMerge | null => {
      queue = queue.filter(item => item.cardId !== 'card'); merge = null;
      const begun = { branch: 'main', open: ['src/menu.ts'], whole: [], worked: false, ...world.begun };
      state.shown = diff({ ...state.shown, open: true, fingerprint: 'f2', merge: begun });
      return begun;
    }),
    stopCardMerge: act1('end', (_input: { cardId: string }) => { state.shown = diff(); }), ...world.api,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  Element.prototype.scrollIntoView ??= () => undefined;
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const handlers = { onAdopted: vi.fn(), onOpenCard: vi.fn(), onDraft: vi.fn(), onOpenPart: vi.fn() };
  const onGoingOn = vi.fn();
  const render = (running = !!world.running, goOn = !!world.goOn) => act(async () => root.render(<SharedProject.Provider value={!!world.shared}><CardChanges goOn={goOn} onGoingOn={onGoingOn} card={cards[0]!} running={running} round={0} areaRef={null} loading="…"
    snapshot={{ cards, queue: { state: 'off' } } as unknown as ProjectSnapshot} {...handlers}>{null}</CardChanges></SharedProject.Provider>));
  await render();
  const bar = () => host.querySelector<HTMLElement>('.adoption-bar');
  const buttons = () => [...bar()?.querySelectorAll('button') ?? []].map(button => button.textContent);
  /** Presses a button once it answers, like a person who has read the question. */
  async function press(label: string, within: ParentNode = host) {
    const find = () => [...within.querySelectorAll('button')].find(button => button.textContent?.trim() === label);
    await vi.waitFor(async () => { await act(async () => undefined); if (!find() || find()!.disabled) throw Error(`„${label}“ is not ready: ${host.textContent?.slice(0, 200)}`); });
    await act(async () => find()!.click());
  }
  await vi.waitFor(async () => { await act(async () => undefined); expect(host.querySelector('.review-diff, .adoption-bar')).not.toBeNull(); });
  return { host, studio, calls, state, bar, buttons, press, render, unmount: () => root.unmount(), onGoingOn, queue: () => queue, ...handlers };
}
const step = (view: { bar: () => HTMLElement | null }) => view.bar()?.dataset.step;

describe('keyboard at the adoption decision', () => {
  // jsdom sends the key events but does not activate the focused button by itself.
  const enter = () => act(async () => {
    const active = document.activeElement!;
    const allowed = active.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    if (allowed && active instanceof HTMLButtonElement) active.click();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  });

  async function queued() {
    const view = await mount({ queue: [row()], script: 'verify' });
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.buttons()).toEqual(['Übernehmen', 'Nicht mehr vormerken']); });
    view.bar()!.querySelectorAll('button')[1]!.focus();
    return view;
  }

  it.each([
    ['refused', { agentReview: { verdict: 'refused' as const, by: 'Mira' } }, 'Trotzdem übernehmen'],
    ['stopped', { lastRun: 'stopped' as const }, 'Trotzdem übernehmen'],
    ['untested', { untested: { script: null, others: false } }, 'Ohne Test übernehmen'],
  ] as const)('leaves the %s result untouched on a second Enter', async (_, options, label) => {
    const view = await mount(options);
    const bar = view.bar()!;
    bar.scrollIntoView = vi.fn();
    bar.querySelector('button')!.focus();
    await enter();
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(step(view)).toBe('confirm');
      expect(bar.querySelector('button')!.disabled).toBe(false);
    });
    await enter();
    expect(view.calls).toEqual(['enqueue', 'prepare']);
    expect(view.queue()[0]?.state).toBe('ready');
    expect(document.activeElement).toBe(bar);
    expect(bar.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
    const action = bar.querySelector('button')!;
    expect(action.textContent).toBe(label);
    action.focus();
    await enter();
    expect(view.calls.slice(-2)).toEqual(['review', 'adopt']);
  });

  it('leaves the keyboard outside while a refusal is being retrieved', async () => {
    const view = await mount({ agentReview: { verdict: 'refused', by: 'Mira' } });
    view.bar()!.scrollIntoView = vi.fn();
    let finish!: () => void;
    const evidence = view.studio.integrationEvidence.getMockImplementation()!;
    view.studio.integrationEvidence.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      return evidence();
    });
    await view.press('Übernehmen');
    const elsewhere = view.host.querySelector<HTMLButtonElement>('.review-diff button:enabled')!;
    elsewhere.focus();
    await act(async () => finish());
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(view.bar()!.querySelector('button')!.disabled).toBe(false);
    });
    expect(document.activeElement).toBe(elsewhere);
    expect(view.bar()!.scrollIntoView).not.toHaveBeenCalled();
    expect(view.calls).toEqual(['enqueue', 'prepare']);
  });

  it('leaves a second Enter harmless until Tab reaches the adoption button', async () => {
    const view = await queued();
    await enter();
    expect(view.buttons()).toEqual(['Übernehmen']);
    await enter();
    expect(view.calls).toEqual(['withdraw']);
    expect(view.queue()).toEqual([]);
    const bar = view.bar()!;
    expect(document.activeElement).toBe(bar);
    // Follow the normal Tab order from the group into its first enabled control.
    expect(bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))).toBe(true);
    const next = [...bar.querySelectorAll<HTMLButtonElement>('button:enabled')].find(button => button.tabIndex >= 0)!;
    expect(next.textContent).toBe('Übernehmen');
    next.focus();
    await enter();
    expect(view.calls).toEqual(['withdraw', 'enqueue', 'prepare', 'test']);
    expect(step(view)).toBe('confirm');
  });

  it('leaves focus outside the bar if the person moved on during withdrawal', async () => {
    const view = await queued();
    let finish!: () => void;
    const withdraw = view.studio.withdrawIntegration.getMockImplementation()!;
    view.studio.withdrawIntegration.mockImplementationOnce(async id => { await new Promise<void>(resolve => { finish = resolve; }); return withdraw(id); });
    await enter();
    expect(step(view)).toBe('checking');
    const elsewhere = view.host.querySelector<HTMLButtonElement>('.review-diff button:enabled')!;
    elsewhere.focus();
    await act(async () => finish());
    expect(view.calls).toEqual(['withdraw']);
    expect(view.buttons()).toEqual(['Übernehmen']);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('still returns to the main button after cancelling a confirmation', async () => {
    const view = await mount();
    await view.press('Übernehmen');
    expect(view.buttons()).toEqual(['Geprüft, jetzt übernehmen', 'Abbrechen']);
    view.bar()!.querySelectorAll('button')[1]!.focus();
    await enter();
    expect(view.buttons()).toEqual(['Übernehmen']);
    expect(document.activeElement).toBe(view.bar()!.querySelector('button'));
  });
});

describe('the way of a card into the project', () => {
  it('needs two clicks, and the second one is the confirmation for exactly what is shown', async () => {
    const view = await mount();
    expect(view.bar()!.textContent).toContain('Noch nicht im Projekt');
    expect(view.buttons()).toEqual(['Übernehmen']);
    // It comes before everything that was changed.
    expect(view.bar()!.compareDocumentPosition(view.host.querySelector('.review-diff')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await view.press('Übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare']);
    expect(view.bar()!.textContent).toContain('Alles geprüft? Dann kommt es jetzt ins Projekt.');
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'review', 'adopt']);
    expect(view.studio.approveIntegration).toHaveBeenCalledWith({ cardId: 'card', confirm: true });
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
    expect(view.onAdopted).toHaveBeenCalledOnce();
  });

  it('offers the upload below the bar once the card is in the project, and not again when the card is opened later', async () => {
    const upload = { repositoryId: 'r1', on: false, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null };
    const api = { gitUpload: vi.fn(async () => upload), onGitUpload: () => () => undefined }, view = await mount({ api });
    await view.press('Übernehmen');
    expect(api.gitUpload).not.toHaveBeenCalled();
    await view.press('Geprüft, jetzt übernehmen');
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.host.querySelector('.git-upload')?.textContent).toContain('github.com/mara/shop'); });
    expect(api.gitUpload).toHaveBeenCalledWith({ projectId: 'project', look: true });
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
    const later = await mount({ api, shown: diff({ files: [] }), queue: [row({ state: 'integrated' })] });
    await vi.waitFor(() => expect(later.bar()?.textContent).toContain('Ins Projekt übernommen'));
    expect(later.host.querySelector('.git-upload')).toBeNull();
  });

  it('does not take a double click for the confirmation', async () => {
    const view = await mount();
    await view.press('Übernehmen');
    const confirm = [...view.bar()!.querySelectorAll('button')].find(button => button.textContent === 'Geprüft, jetzt übernehmen')!;
    expect(confirm.disabled).toBe(true);
    await act(async () => confirm.click());
    expect(view.calls).not.toContain('adopt');
    await vi.waitFor(async () => { await act(async () => undefined); expect(document.activeElement).toBe(confirm); });
  });

  it('takes the card out of the line when the person steps back, so later cards are free', async () => {
    const view = await mount();
    await view.press('Übernehmen'); await view.press('Abbrechen');
    expect(view.queue()).toEqual([]);
    expect(view.buttons()).toEqual(['Übernehmen']);
    expect(view.calls).toEqual(['enqueue', 'prepare', 'withdraw']);
  });

  it('gives the place back when the card is closed after a look only', async () => {
    const view = await mount();
    await view.press('Übernehmen');
    expect(view.studio.releaseIntegration).not.toHaveBeenCalled();
    act(() => view.unmount());
    expect(view.studio.releaseIntegration).toHaveBeenCalledExactlyOnceWith('card');
  });

  it.each(['released', 'refused', undefined] as const)('places the keyboard safely after an automatic comparison (review %s)', async verdict => {
    const { host, unmount, calls } = await mount(verdict && { agentReview: { verdict, by: 'Mira' } });
    act(() => unmount());
    // A browser takes the focus away from a button that is disabled. The page of the test does not do that by itself.
    const browser = new MutationObserver(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLButtonElement) || !active.disabled) return;
      const other = document.body.appendChild(document.createElement('input')); other.focus(); other.remove();
    });
    browser.observe(host, { subtree: true, attributes: true, childList: true });
    const root = createRoot(host), slow = window.studio.prepareIntegration;
    window.studio.prepareIntegration = async id => { await new Promise(resolve => setTimeout(resolve, 20)); return slow(id); };
    onTestFinished(() => { browser.disconnect(); act(() => root.unmount()); });
    await act(async () => root.render(<ResultAdoption projectId="project" cardId="card" language="de" showCode={false} onAdopted={() => undefined} onCancel={() => undefined} />));
    const bar = host.querySelector<HTMLElement>('.adoption-bar')!;
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(bar.dataset.step).toBe('confirm');
      expect(bar.querySelector('button')!.disabled).toBe(false);
      expect(document.activeElement).toBe(verdict === 'refused' ? bar : bar.querySelector('button'));
    });
    expect(bar.querySelector('button')!.textContent).toBe(verdict === 'refused' ? 'Trotzdem übernehmen' : 'Geprüft, jetzt übernehmen');
    expect(calls).toEqual(['enqueue', 'prepare']);
  });

  it('says at once what is still in the way when the adoption was begun on another page', async () => {
    const view = await mount({ goOn: true, blocked: 'The latest saved browser QA report failed. Review it before integration.' });
    await vi.waitFor(async () => { await act(async () => undefined); expect(step(view)).toBe('stuck'); });
    expect(view.buttons()).toEqual(['Prüfung ansehen', 'Erneut prüfen', 'Abbrechen']);
    expect(view.onGoingOn).toHaveBeenCalledOnce();
    // Only this once. After stepping back nothing starts by itself.
    await view.render(false, false);
    await view.press('Abbrechen');
    expect(view.buttons()).toEqual(['Übernehmen']);
    expect(view.calls).toEqual(['enqueue', 'prepare', 'withdraw']);
  });

  it('waits for the agent and asks for the whole comparison first', async () => {
    const view = await mount({ running: true });
    expect(view.bar()!.textContent).toBe('Der Agent arbeitet noch an dieser Karte.');
    await view.render(false);
    expect(view.buttons()).toEqual(['Übernehmen']);
    view.state.shown = diff({ files: [{ ...diff().files[0]!, hidden: 2 }] });
    await view.press('Aktualisieren');
    expect(view.buttons()).toEqual(['Alles zeigen']);
    expect(view.calls).toEqual([]);
  });

  it('shows what the agent did as soon as it is done', async () => {
    const view = await mount({ running: true, shown: diff({ files: [] }) });
    expect(view.bar()).toBeNull();
    view.state.shown = diff({ open: true, fingerprint: 'f2' });
    await view.render(false);
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.buttons()).toEqual(['Übernehmen']); });
    expect(view.host.querySelector('.review-diff')!.textContent).toContain('src/beds.ts');
    // Every other change of the card leaves the comparison alone.
    const reads = view.studio.previewCardDiff.mock.calls.length;
    await view.render(false);
    await view.render(true);
    expect(view.studio.previewCardDiff).toHaveBeenCalledTimes(reads);
  });

  it('shows no bar while there is nothing to adopt', async () => {
    expect((await mount({ shown: diff({ files: [] }) })).bar()).toBeNull();
  });

  it('asks to look again when something was added after the comparison was read', async () => {
    const view = await mount({ api: { prepareIntegration: vi.fn(async () => row({ state: 'ready', sourceHead: merged })) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('moved');
    expect(view.studio.previewCardDiff).toHaveBeenCalledTimes(2);
    expect(view.calls).not.toContain('adopt');
  });
});

describe('out of the project again', () => {
  const look = (more: Partial<TakeBackLook> = {}): TakeBackLook => ({ ...diff(), files: [{ ...diff().files[0]!, status: 'deleted' }], way: 'back', token: 'one', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false, ...more });
  const upload = { repositoryId: 'r1', on: true, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null };

  it('goes with one click after a short look, and the card is open again', async () => {
    const queue = [row({ state: 'integrated' })], api = { lookAtTakeBack: vi.fn(async () => look()), gitUpload: vi.fn(async () => upload), onGitUpload: () => () => undefined,
      takeBack: vi.fn(async () => { queue.length = 0; view.state.shown = diff(); return { way: 'back', branch: 'main', commit: merged, column: 'Prüfen' }; }), integrationQueue: vi.fn(async () => [...queue]) };
    const view = await mount({ api, shown: diff({ files: [] }) });
    await vi.waitFor(() => expect(view.buttons()).toEqual(['Zurücknehmen']));
    expect(api.lookAtTakeBack).not.toHaveBeenCalled();
    await view.press('Zurücknehmen');
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.bar()!.textContent).toContain('Aus dem Projekt zurücknehmen?'); });
    expect(api.takeBack).not.toHaveBeenCalled();
    await view.press('Zurücknehmen');
    expect(api.takeBack).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', cardId: 'card', token: 'one', confirm: true });
    expect(view.bar()!.textContent).toContain('Nicht mehr im ProjektDie Karte steht wieder unter „Prüfen“.');
    expect(view.host.querySelectorAll('.adoption-bar')).toHaveLength(1);
    expect(view.onAdopted).toHaveBeenCalledOnce();
    // It goes up like every adoption, and the page says so.
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.host.querySelector('.git-upload')?.textContent).toContain('github.com/mara/shop'); });
    // What an agent does next goes in the usual way.
    await view.render(true); await view.render(false);
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.bar()!.textContent).toContain('Noch nicht im Projekt'); });
    expect(view.buttons()).toEqual(['Übernehmen']);
  });

  it('leaves everything as it is after stepping back', async () => {
    const api = { lookAtTakeBack: vi.fn(async () => look()), takeBack: vi.fn() }, view = await mount({ api, shown: diff({ files: [] }), queue: [row({ state: 'integrated' })] });
    await view.press('Zurücknehmen'); await view.press('Abbrechen');
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
    expect(api.takeBack).not.toHaveBeenCalled(); expect(view.onAdopted).not.toHaveBeenCalled();
    // The page closes on Escape only while the keyboard is still in it.
    await vi.waitFor(async () => { await act(async () => undefined); expect(document.activeElement?.textContent).toBe('Zurücknehmen'); });
  });

  it('can come back later, also after the folder of the card is gone', async () => {
    const api = { lookAtTakeBack: vi.fn(async () => look({ way: 'again' })) }, view = await mount({ api, shown: null });
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.bar()?.textContent).toBe('Nicht mehr im ProjektDoch wieder übernehmen'); });
  });
});

describe('the answer of an independent review', () => {
  it('stands at the question before the adoption', async () => {
    const view = await mount({ agentReview: { by: 'Prüfer', verdict: 'released' }, script: 'verify' });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Prüfer hat diesen Stand unabhängig geprüft und freigegeben. „npm run verify“ ist bestanden.');
    expect(view.buttons()).toEqual(['Geprüft, jetzt übernehmen', 'Abbrechen']);
  });

  it('says that nobody reviewed both together once the project moved on', async () => {
    const view = await mount({ agentReview: { by: 'Prüfer', verdict: 'released', joined: true }, blocked: diverged, untested: { script: null, others: false } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Prüfer hat die Änderung dieser Karte freigegeben, aber nicht beides zusammen geprüft.');
    expect(view.bar()!.textContent).not.toContain('unabhängig geprüft und freigegeben');
    expect(view.buttons()).toContain('Ohne Test übernehmen');
  });

  it.each([[{}, 'Trotzdem übernehmen'], [{ lastRun: 'stopped' as const }, 'Trotzdem übernehmen'], [{ blocked: diverged, untested: { script: null, others: false } }, 'Ohne Test übernehmen']])(
    'makes a refused state a decision of its own: %j', async (more, label) => {
      const view = await mount({ ...more, agentReview: { by: 'Prüfer', verdict: 'refused' } });
      await view.press('Übernehmen');
      expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('Prüfer hat diesen Stand nicht freigegeben.');
      expect(view.bar()!.textContent!.includes('Der letzte Lauf wurde gestoppt.')).toBe('lastRun' in more);
      expect(view.bar()!.textContent).not.toContain('Alles geprüft?');
      expect(view.calls).not.toContain('adopt');
      await view.press(label);
      expect(view.bar()!.textContent).toContain('Ins Projekt übernommen');
    });
});

describe('a last run that proves nothing', () => {
  it('says so instead of the usual question, and takes the answer along', async () => {
    const view = await mount({ lastRun: 'stopped' });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('Der letzte Lauf wurde gestoppt.');
    expect(view.bar()!.textContent).toContain('Vielleicht ist die Arbeit nur halb fertig. Sieh dir die Änderungen genau an.');
    expect(view.bar()!.textContent).not.toContain('Alles geprüft?');
    expect(view.buttons()).toEqual(['Trotzdem übernehmen', 'Neuen Lauf vorbereiten', 'Abbrechen']);
    expect(view.calls).toEqual(['enqueue', 'prepare']);
    await view.press('Trotzdem übernehmen');
    expect(view.studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', confirm: true, lastRun: 'stopped' });
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
  });

  it('tells a run in the project folder apart from a stopped one', async () => {
    const view = await mount({ lastRun: 'elsewhere' });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Der letzte Lauf hat im Projektordner gearbeitet.');
    expect(view.bar()!.textContent).toContain('Übernommen wird nur, was hier unter den Änderungen steht.');
    expect(view.bar()!.textContent).not.toMatch(/gestoppt|halb fertig/);
    await view.press('Trotzdem übernehmen');
    expect(view.studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', confirm: true, lastRun: 'elsewhere' });
  });

  it('asks also after a passed test, and can lead to a new run instead', async () => {
    const view = await mount({ lastRun: 'stopped', script: 'verify' });
    await view.press('Übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'test']);
    expect(view.bar()!.textContent).toContain('Der letzte Lauf wurde gestoppt.');
    expect(view.bar()!.textContent).toContain('„npm run verify“ ist bestanden.');
    await view.press('Neuen Lauf vorbereiten');
    expect(view.onOpenPart).toHaveBeenCalledExactlyOnceWith('agent');
    expect(view.calls).not.toContain('adopt');
  });

  it('names both doubts when no test exists for the joined result either', async () => {
    const view = await mount({ lastRun: 'stopped', blocked: diverged, untested: { script: null, others: false } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Der letzte Lauf wurde gestoppt.');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('kein');
    await view.press('Ohne Test übernehmen');
    expect(view.studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', confirm: true, withoutTest: true, lastRun: 'stopped' });
  });

  it('does not count as released when the project takes over by itself', async () => {
    const view = await mount({ lastRun: 'stopped', automatic: true, script: 'verify', queue: [row({ state: 'ready' })],
      api: { integrationEvidence: vi.fn(async () => ({ configuredScript: 'verify', lastRun: 'stopped', review: { current: true }, test: { current: true, state: 'passed', outputTail: '' } })) } });
    expect(step(view)).toBe('open');
    await view.press('Übernehmen');
    expect(view.buttons()).toContain('Trotzdem übernehmen');
  });

  it.each([['The latest card run must finish successfully in its saved worktree.', 'enqueue'], ['The latest card run is no longer a successful worktree run.', 'prepare']] as const)(
    'explains a failed run in plain words: %s', async (reason, at) => {
      const view = await mount(at === 'prepare' ? { blocked: reason } : { api: { enqueueIntegration: vi.fn(async () => { throw Error(reason); }) } });
      await view.press('Übernehmen');
      expect(view.bar()!.textContent).toContain('Der letzte Lauf im Ordner dieser Karte ist nicht fertig geworden.');
      expect(view.bar()!.textContent).not.toMatch(/Worktree|Agentenlauf/);
      expect(view.buttons()).toContain('Neuen Lauf vorbereiten');
    });
});

describe('the required test', () => {
  it('runs by itself while the person reads, and offers the agent when it fails', async () => {
    let finish = () => undefined as void;
    const view = await mount({ script: 'verify', tests: ['failed', 'passed'] });
    const run = view.studio.runIntegrationTest.getMockImplementation()!;
    view.studio.runIntegrationTest.mockImplementationOnce(async () => { await new Promise<void>(resolve => { finish = resolve; }); return run(); });
    await view.press('Übernehmen');
    expect(step(view)).toBe('testing');
    expect(view.bar()!.textContent).toContain('Test „npm run verify“ läuft …');
    expect(view.bar()!.textContent).toContain('führt Code aus dem Projekt auf diesem Gerät aus');
    expect([...view.bar()!.querySelectorAll('button')].map(button => [button.textContent, button.disabled])).toEqual([['Geprüft, jetzt übernehmen', true], ['Abbrechen', false]]);
    await act(async () => finish());
    expect(view.bar()!.textContent).toContain('Der Test ist nicht bestanden. Übernommen wurde nichts.');
    expect(view.host.querySelector('.adoption-more pre')!.textContent).toBe('line of output');
    await view.press('Vom Agenten beheben lassen');
    expect(view.onDraft.mock.calls[0]![0]).toContain('npm run verify');
    expect(view.onDraft.mock.calls[0]![0]).toContain('line of output');
    await view.press('Test wiederholen');
    expect(step(view)).toBe('confirm');
    expect(view.bar()!.textContent).toContain('„npm run verify“ ist bestanden.');
    expect(view.calls).not.toContain('adopt');
  });

  it('stops with the person and takes the card out of the line', async () => {
    let finish = () => undefined as void;
    const view = await mount({ script: 'verify', api: { runIntegrationTest: vi.fn(() => new Promise(resolve => { finish = () => resolve({ current: true, state: 'failed', outputTail: '[Test stopped.]' }); })),
      stopIntegrationTest: vi.fn(async () => finish()) } });
    await view.press('Übernehmen'); await view.press('Abbrechen');
    await vi.waitFor(async () => { await act(async () => undefined); expect(step(view)).toBe('open'); });
    expect(view.studio.stopIntegrationTest).toHaveBeenCalledWith('card');
    expect(view.queue()).toEqual([]);
    expect(view.calls).toEqual(['enqueue', 'prepare', 'withdraw']);
    // The answer to the stopped test does not come back later.
    expect(view.buttons()).toEqual(['Übernehmen']);
  });

  it('does not repeat a test by itself that already failed for exactly this state', async () => {
    const view = await mount({ script: 'verify', api: { integrationEvidence: vi.fn(async () => ({ configuredScript: 'verify', review: null, test: { current: true, state: 'failed', outputTail: 'from before' } })) } });
    await view.press('Übernehmen');
    expect(view.host.querySelector('.adoption-more pre')!.textContent).toBe('from before');
    expect(view.calls).not.toContain('test');
    await view.press('Test wiederholen');
    expect(step(view)).toBe('confirm');
  });
});

describe('a folder that stays behind', () => {
  const left = (more: Partial<LeftIntegration> = {}): LeftIntegration => ({ name: 'integration-5-card', files: ['.env', 'node_modules/'], ownWork: false, seen: 's1', ...more });
  const place = (view: { host: HTMLElement }) => view.host.querySelector('.adoption-left');

  it('is shown after stepping back and goes with a second answer', async () => {
    let folders: LeftIntegration[] = [];
    const api = { leftIntegrations: vi.fn(async () => folders), removeLeftIntegration: vi.fn(async () => { folders = []; return true; }), openLeftIntegration: vi.fn(async () => undefined) };
    const view = await mount({ api });
    expect(place(view)).toBeNull();
    await view.press('Übernehmen');
    folders = [left()];
    // The question comes first.
    expect(place(view)).toBeNull();
    await view.press('Abbrechen');
    await vi.waitFor(async () => { await act(async () => undefined); expect(place(view)).not.toBeNull(); });
    expect(place(view)!.textContent).toContain('Vom Zusammenführen liegt noch ein Ordner da. Darin sind Dateien, die Git nicht mitnimmt:.envnode_modules/');
    await view.press('Ordner öffnen');
    expect(api.openLeftIntegration).toHaveBeenCalledWith({ cardId: 'card', name: 'integration-5-card' });
    await view.press('Ordner löschen');
    expect(place(view)!.textContent).toContain('endgültig weg');
    const now = [...place(view)!.querySelectorAll('button')];
    expect(now.map(button => [button.textContent, button.disabled])).toEqual([['Endgültig löschen', true], ['Zurück', false]]);
    expect(document.activeElement).toBe(now[1]);
    await view.press('Zurück');
    expect(api.removeLeftIntegration).not.toHaveBeenCalled();
    await view.press('Ordner löschen'); await view.press('Endgültig löschen');
    expect(api.removeLeftIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', name: 'integration-5-card', seen: 's1' });
    await vi.waitFor(async () => { await act(async () => undefined); expect(place(view)).toBeNull(); });
    expect(document.activeElement).toBe(view.bar());
  });

  it('says what is in the way, asks again after a change and never offers to delete work', async () => {
    let folders = [left()];
    const removeLeftIntegration = vi.fn(async (): Promise<boolean> => { throw new Error('EPERM: operation not permitted, rename'); });
    const view = await mount({ api: { leftIntegrations: vi.fn(async () => folders), removeLeftIntegration } });
    await view.press('Ordner löschen'); await view.press('Endgültig löschen');
    expect(place(view)!.querySelector('[role=alert]')!.textContent).toContain('Vielleicht benutzt ihn noch ein Programm');
    expect(place(view)!.textContent).not.toContain('EPERM');
    removeLeftIntegration.mockImplementationOnce(async () => { folders = [left({ files: ['.env', 'notes.txt'], seen: 's2' })]; return false; });
    await view.press('Ordner löschen'); await view.press('Endgültig löschen');
    expect(place(view)!.textContent).toContain('notes.txt');
    expect(place(view)!.querySelector('[role=alert]')).toBeNull();
    folders = [left({ files: [], ownWork: true, seen: '' })];
    await view.press('Ordner löschen');
    removeLeftIntegration.mockResolvedValueOnce(false);
    await view.press('Endgültig löschen');
    expect(place(view)!.textContent).toBe('Vom Zusammenführen liegt noch ein Ordner da, in dem jemand gearbeitet hat.Ordner öffnen');
  });
});

describe('work without a commit', () => {
  const open = (more: Partial<CardDiffPreview> = {}) => diff({ sourceHead: target, open: true, ...more });

  it('goes the same way with the same two clicks, because the app saves what is on screen', async () => {
    const view = await mount({ shown: open() });
    expect(view.buttons()).toEqual(['Übernehmen']);
    await view.press('Übernehmen');
    expect(view.studio.saveCardWork).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', fingerprint: 'f1' });
    // Nothing on screen has to be read again for that.
    expect(view.studio.previewCardDiff).toHaveBeenCalledOnce();
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls).toEqual(['save', 'enqueue', 'prepare', 'review', 'adopt']);
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
  });

  it.each([['does not take its own commit for news', false, 'confirm'], ['notices what came on top of it', true, 'moved']] as const)('%s', async (_name, onTop, next) => {
    const view = await mount({ shown: open() });
    await view.press('Übernehmen');
    view.state.shown = diff({ sourceHead: 'd'.repeat(40), fingerprint: 'f2', open: onTop });
    await view.press('Aktualisieren');
    expect(step(view)).toBe(next);
  });

  it('shows the changes again when the folder holds something else by now', async () => {
    const view = await mount({ shown: open(), api: { saveCardWork: vi.fn(async () => ({ saved: false, same: false, head: target })) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('moved');
    expect(view.calls).toEqual([]);
    expect(view.studio.previewCardDiff).toHaveBeenCalledTimes(2);
  });

  it('asks again when somebody goes on in the folder after the confirmation was offered', async () => {
    const view = await mount({ shown: open(), api: { approveIntegration: vi.fn(async () => row({ state: 'blocked', reason: 'Worktree hat nicht committete Änderungen.' })) } });
    await view.press('Übernehmen');
    view.state.shown = open({ fingerprint: 'f2' });
    await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('moved');
    await view.press('Angesehen, weiter');
    expect(view.studio.saveCardWork).toHaveBeenLastCalledWith({ cardId: 'card', fingerprint: 'f2' });
    expect(step(view)).toBe('confirm');
  });

  it('opens the folder of the card for something that cannot go along', async () => {
    const openCardWorktree = vi.fn(async () => undefined);
    const view = await mount({ shown: open(), api: { openCardWorktree, saveCardWork: vi.fn(async () => { throw new Error('„inner/“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.'); }) } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('„inner/“ lässt sich nicht mit übernehmen');
    expect(view.buttons()).toEqual(['Ordner öffnen', 'Erneut prüfen']);
    await view.press('Ordner öffnen');
    expect(openCardWorktree).toHaveBeenCalledWith({ projectId: 'project', cardId: 'card' });
  });

  it('names a new file that may hold credentials next to the confirmation', async () => {
    const files = [...diff().files, { ...diff().files[0]!, path: 'config/.env' }];
    const view = await mount({ shown: open({ files }) });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('„config/.env“ kann Zugangsdaten enthalten.');
  });

  it('is saved before the card is put in line without a look at it', async () => {
    const view = await mount({ shown: open() });
    await view.press('Diese Karte vormerken');
    expect(view.calls).toEqual(['save', 'enqueue']);
    expect(view.studio.saveCardWork).toHaveBeenCalledWith({ cardId: 'card' });
  });
});

describe('what is in the way', () => {
  const requirement = 'A decision, rule or source permission changed or could not be verified. Check the current requirement with the agent or start a new run before integrating.';
  it.each([
    ['Worktree hat nicht committete Änderungen.', 'commit'], ['Worktree hat nicht committete Änderungen. ' + diverged, 'commit'],
    ['Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.', 'agent'], [diverged, 'merge'],
    [diverged + ' Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: a.txt.', 'target'], [diverged + ' Im Ziel-Checkout läuft bereits ein Git-Vorgang.', 'other'], ['The latest card run is no longer a successful worktree run.', 'rerun'], [requirement, 'rerun'],
    ['The latest saved browser QA report failed. Review it before integration.', 'qa'],
    ['„inner/“ lässt sich nicht mit übernehmen. Verschiebe oder lösche es im Arbeitsordner der Karte.', 'files'],
    ['Hier liegen 900 neue Dateien. Meist fehlt dann ein Ordner wie node_modules in .gitignore.', 'files'],
    ["Error invoking remote method 'studio:approveIntegration': Error: Another card is going into this target branch right now.", 'order'], [null, 'other'],
  ])('%s', (reason, obstacle) => expect(obstacleOf(reason)).toBe(obstacle));

  it.each([['The latest card run is no longer a successful worktree run.', 'Neuen Lauf vorbereiten', 'agent'],
    ['The latest saved browser QA report failed. Review it before integration.', 'Prüfung ansehen', 'test']])('leads to the right part of the card: %s', async (blocked, label, part) => {
    const view = await mount({ blocked });
    await view.press('Übernehmen'); await view.press(label);
    expect(view.onOpenPart).toHaveBeenCalledWith(part);
  });

  it('says in plain words that a requirement changed after the run, and leads to a new one', async () => {
    const view = await mount({ blocked: requirement });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Eine Entscheidung, Regel oder Quelle für diese Karte hat sich geändert oder ließ sich nicht bestätigen. Starte den Agenten noch einmal mit der aktuellen Vorgabe');
    expect(view.bar()!.textContent).not.toContain('permission');
    expect(view.buttons()).toContain('Erneut prüfen');
    await view.press('Neuen Lauf vorbereiten');
    expect(view.onOpenPart).toHaveBeenCalledWith('agent');
  });

  const lines = (view: { host: HTMLElement }) => [...view.host.querySelectorAll('.adoption-more li')].map(entry => entry.textContent);
  const rule: ChangedRequirement = { kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.' };
  const lamp: ChangedRequirement = { kind: 'decision', change: 'new', text: 'Die Lampen am Fenster sind gelb.', via: 'possible', cards: ['Lampen in der Küche'], words: ['Fenster'] };
  const lampLine = 'Neue Entscheidung: „Die Lampen am Fenster sind gelb.“Entschieden für „Lampen in der Küche“. Gemeinsames Wort: Fenster';
  const meanwhile = 'Noch ist nichts übernommen. Während du geprüft hast, hat sich etwas geändert.', moved = 'Card changed since preparation. Prepare again.';

  it('names each requirement that changed after the run, and hands them to the agent as a draft', async () => {
    const view = await mount({ blocked: requirement, requirements: { changed: [rule,
      { kind: 'decision', change: 'new', text: 'Die Sitze sind blau.', via: 'prerequisite', cards: ['Sitze'] },
      { kind: 'source', change: 'gone' }], nearby: [] } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('stuck');
    const said = view.bar()!.querySelector('[role=alert]')!;
    expect(said.textContent).toContain('Seit dem letzten Lauf gelten andere Vorgaben. Ob das Ergebnis dazu passt, ist nicht geprüft.');
    expect(said.textContent).toContain('Du schickst ihn selbst ab.');
    expect(lines(view)).toEqual(['Neue Regel: „Antworte auf Deutsch.“', 'Neue Entscheidung: „Die Sitze sind blau.“Entschieden für „Sitze“, worauf diese Karte aufbaut.',
      'Eine Quelle für diese Karte ist nicht mehr freigegeben.']);
    expect(view.buttons()).toEqual(['Neuen Lauf vorbereiten', 'Erneut prüfen', 'Abbrechen']);
    await view.press('Neuen Lauf vorbereiten');
    expect(view.onDraft).toHaveBeenCalledExactlyOnceWith('Seit deinem letzten Lauf hat sich geändert:\n- Neue Regel: „Antworte auf Deutsch.“\n- Neue Entscheidung: „Die Sitze sind blau.“ (Entschieden für „Sitze“, worauf diese Karte aufbaut.)'
      + '\n- Eine Quelle für diese Karte ist nicht mehr freigegeben.\n\nPrüfe, ob das Ergebnis dazu passt. Ändere nur, was dafür nötig ist, und sag am Ende, was du geprüft hast.');
    expect(view.onOpenPart).not.toHaveBeenCalled();
    expect(view.calls).toEqual(['enqueue', 'prepare']);
    // Somebody took all of it back.
    view.state.blocked = null; view.state.requirements = undefined;
    await view.press('Erneut prüfen');
    expect(step(view)).toBe('confirm'); expect(lines(view)).toEqual([]);
  });

  it('shows a decision that may concern the card before the last click, which still counts', async () => {
    const view = await mount({ requirements: { changed: [], nearby: [lamp] } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    const said = view.bar()!.querySelector('[role=alert]')!;
    expect(said.textContent).toContain('Alles geprüft? Dann kommt es jetzt ins Projekt.');
    expect(said.querySelector('[data-warning]')!.textContent).toBe('Seit dem letzten Lauf hat sich etwas geändert, das auch diese Karte betreffen könnte.');
    expect(said.hasAttribute('data-wrong')).toBe(false);
    expect(lines(view)).toEqual([lampLine]);
    await view.press('Neuen Lauf vorbereiten');
    expect(view.onDraft.mock.calls[0]![0]).toContain('- Neue Entscheidung: „Die Lampen am Fenster sind gelb.“ (Entschieden für „Lampen in der Küche“. Gemeinsames Wort: Fenster)');
    expect(view.calls).toEqual(['enqueue', 'prepare']);
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'review', 'adopt']);
  });

  const talk: ChangedRequirement = { ...rule, talkOnly: true }, talkLine = 'Neue Regel: „Antworte auf Deutsch.“Nur fürs Gespräch, nicht fürs Ergebnis.';
  const talkSince = 'Seit dem letzten Lauf hat sich geändert, wie der Agent mit dir schreiben soll.';

  it('names a rule that is only about the talk calmly before the last click', async () => {
    const view = await mount({ requirements: { changed: [], nearby: [talk] } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    const said = view.bar()!.querySelector('[role=status]')!;
    expect(said.textContent).toContain('Alles geprüft? Dann kommt es jetzt ins Projekt.');
    expect(said.textContent).toContain(talkSince);
    expect(said.querySelector('[data-warning]')).toBeNull();
    expect(lines(view)).toEqual([talkLine]);
    expect(view.buttons()).toEqual(['Geprüft, jetzt übernehmen', 'Abbrechen']);
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'review', 'adopt']);
  });

  it.each([['released', 'Geprüft, jetzt übernehmen'], ['refused', 'Trotzdem übernehmen']] as const)('stands beside a review that %s the work, with one main button', async (verdict, label) => {
    const view = await mount({ agentReview: { verdict, by: 'Mira' }, requirements: { changed: [], nearby: [talk] } });
    await view.press('Übernehmen');
    const said = view.bar()!.querySelector('p')!;
    expect(said.textContent).toContain('Mira');
    expect(said.textContent).toContain(talkSince);
    expect([...view.host.querySelectorAll('.primary-button')].map(button => button.textContent)).toEqual([label]);
    expect(lines(view)).toEqual([talkLine]);
  });

  it('keeps the warning when something else may concern the card as well', async () => {
    const view = await mount({ requirements: { changed: [], nearby: [lamp, talk] } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[role=alert] [data-warning]')!.textContent).toBe('Seit dem letzten Lauf hat sich etwas geändert, das auch diese Karte betreffen könnte.');
    expect(view.bar()!.textContent).not.toContain(talkSince);
    expect(lines(view)).toEqual([lampLine, talkLine]);
  });

  it.each<[string, boolean, { changed: ChangedRequirement; shared?: boolean }]>([['says at a card held by a rule', true, { changed: rule }], ['does not say at a card held by a decision', false, { changed: { ...lamp, via: 'direct' } }],
    ['does not say in a shared project', false, { changed: rule, shared: true }]])('%s where a rule can be set to the talk', async (_, says, { changed, shared }) => {
    const view = await mount({ blocked: requirement, shared, requirements: { changed: [changed], nearby: [] } });
    await view.press('Übernehmen');
    expect(lines(view)).toHaveLength(1);
    expect(view.host.querySelector('.adoption-more')!.textContent!.includes('Betrifft eine Regel nur, wie der Agent mit dir schreibt? Stell das unter „Workflows“ in den Projektregeln ein.')).toBe(says);
  });

  it.each([['without a test', { untested: { script: null, others: false } }, 'Ohne Test übernehmen'], ['after a stopped run', { lastRun: 'stopped' as const }, 'Trotzdem übernehmen']])(
    'shows it as well %s', async (_, world, label) => {
      const view = await mount({ ...world, requirements: { changed: [], nearby: [lamp] } });
      await view.press('Übernehmen');
      expect(view.bar()!.querySelector('[data-warning]')!.textContent).toContain('das auch diese Karte betreffen könnte.');
      expect(lines(view)).toEqual([lampLine]);
      await view.press(label);
      expect(view.calls.slice(-2)).toEqual(['review', 'adopt']);
    });

  it('moves focus off the reused confirmation when the next review refuses the work', async () => {
    const world = { agentReview: { verdict: 'released', by: 'Erin' } as AgentReviewAnswer };
    const view = await mount(world);
    await view.press('Übernehmen');
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(document.activeElement?.textContent).toBe('Geprüft, jetzt übernehmen');
    });
    view.studio.attestIntegrationReview.mockImplementationOnce(async () => {
      view.state.requirements = { changed: [], nearby: [lamp] };
      world.agentReview = { verdict: 'refused', by: 'Sam' };
      throw Error(moved);
    });
    await view.press('Geprüft, jetzt übernehmen');
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(view.bar()!.textContent).toContain('Sam hat diesen Stand nicht freigegeben.');
      expect(view.bar()!.querySelector('button')!.disabled).toBe(false);
    });
    expect(document.activeElement).toBe(view.bar());
    expect(view.calls).toEqual(['enqueue', 'prepare', 'prepare']);
  });

  it('takes nothing over when a decision arrives while the person is looking, and shows it first', async () => {
    const view = await mount({ api: { attestIntegrationReview: vi.fn(async () => {
      if (view.state.requirements) { view.calls.push('review'); return; }
      view.state.requirements = { changed: [], nearby: [lamp] };
      throw Error(`Error invoking remote method 'studio:attestIntegrationReview': Error: ${moved}`);
    }) } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[data-warning]')).toBeNull();
    await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('confirm');
    expect(view.bar()!.querySelector('[role=alert] [data-warning]')!.textContent).toBe(`${meanwhile} Das könnte auch diese Karte betreffen.`);
    expect(lines(view)).toEqual([lampLine]);
    expect(view.calls).toEqual(['enqueue', 'prepare', 'prepare']);
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'prepare', 'review', 'adopt']);
  });

  it('asks once more when a decision is taken back while the person is looking', async () => {
    const attest = vi.fn(async () => undefined).mockImplementationOnce(async () => { view.state.requirements = undefined; throw Error(moved); });
    const view = await mount({ requirements: { changed: [], nearby: [lamp] }, api: { attestIntegrationReview: attest } });
    await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('confirm');
    expect(view.bar()!.querySelector('[role=alert] [data-warning]')!.textContent).toBe(meanwhile);
    expect(lines(view)).toEqual([]); expect(view.calls).not.toContain('adopt');
    await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('done');
  });

  it('holds the card when what arrives at the last click counts for it, and names it', async () => {
    const view = await mount({ api: { attestIntegrationReview: vi.fn(async () => {
      view.state.requirements = { changed: [rule], nearby: [] }; view.state.blocked = requirement;
      throw Error(moved);
    }) } });
    await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('stuck'); expect(lines(view)).toEqual(['Neue Regel: „Antworte auf Deutsch.“']);
    expect(view.calls).not.toContain('adopt');
  });

  it('names what changed when it stops a card that was already released', async () => {
    const timers = vi.spyOn(window, 'setInterval');
    let late: RequirementChanges | undefined;
    const view = await mount({ automatic: true, script: 'verify', queue: [row({ state: 'ready' })], api: { integrationEvidence: vi.fn(async () => ({
      configuredScript: 'verify', review: { current: true }, test: { current: true, state: 'passed', outputTail: '' }, requirements: late })) } });
    await vi.waitFor(async () => { await act(async () => undefined); expect(step(view)).toBe('released'); });
    late = { changed: [rule], nearby: [] };
    Object.assign(view.queue()[0]!, { state: 'blocked', reason: requirement });
    await act(async () => { for (const [tick, delay] of timers.mock.calls) if (delay === 5_000) (tick as () => void)(); });
    await vi.waitFor(async () => { await act(async () => undefined); expect(step(view)).toBe('stuck'); });
    expect(lines(view)).toEqual(['Neue Regel: „Antworte auf Deutsch.“']);
    timers.mockRestore();
  });

  it('still says that the last run failed when a requirement changed as well', async () => {
    const view = await mount({ blocked: 'The latest card run is no longer a successful worktree run.', requirements: { changed: [rule], nearby: [] } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Der letzte Lauf im Ordner dieser Karte ist nicht fertig geworden.');
    expect(lines(view)).toEqual([]);
    await view.press('Neuen Lauf vorbereiten');
    expect(view.onOpenPart).toHaveBeenCalledWith('agent');
  });

  it('says that the card itself changed as long as no requirement did', async () => {
    const view = await mount({ requirements: { changed: [], nearby: [lamp] }, api: { attestIntegrationReview: vi.fn(async () => { throw Error(moved); }) } });
    await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('stuck');
    expect(view.bar()!.textContent).toContain('Die Karte wurde nach der Vorbereitung geändert.');
  });

  it('tests once more when a decision arrives during the test, instead of calling it failed', async () => {
    let runs = 0;
    const view = await mount({ script: 'verify', api: { runIntegrationTest: vi.fn(async () => {
      if (runs++) return { current: true, state: 'passed', outputTail: '' };
      view.state.requirements = { changed: [], nearby: [lamp] };
      return { current: false, state: 'stale', outputTail: '[Prepared source, target, card, or script changed during the test.]' };
    }) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm'); expect(lines(view)).toEqual([lampLine]);
    expect(view.studio.runIntegrationTest).toHaveBeenCalledTimes(2);
  });

  it('does not test for ever when the test itself changes the project', async () => {
    const view = await mount({ script: 'verify', requirements: { changed: [], nearby: [lamp] }, api: { runIntegrationTest: vi.fn(async () => ({ current: false, state: 'stale', outputTail: '[Test changed its isolated source checkout.]' })) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('testFailed');
    expect(view.studio.runIntegrationTest).toHaveBeenCalledOnce();
  });

  it('names the open files of the project folder that Git must not overwrite', async () => {
    const overlap = ['README.md', ...Array.from({ length: 9 }, (_, i) => `note-${i}.txt`)];
    const view = await mount({ blocked: 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: README.md, note-0.txt, note-1.txt und 7 weitere.', api: { reviewCardWorktree: vi.fn(async () => ({ overlap })), openResultDirectory: vi.fn(async () => undefined) } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Diese Dateien sind im Projektordner schon anders. Das Ergebnis würde sie überschreiben.');
    expect(view.bar()!.textContent).toContain('Sichere deine Fassung zuerst mit einem Commit');
    expect([...view.host.querySelectorAll('.adoption-more li')].map(entry => entry.textContent)).toEqual(['README.md', ...Array.from({ length: 7 }, (_, i) => `note-${i}.txt`), '+2']);
    await view.press('Projektordner öffnen');
    expect((view.studio as unknown as { openResultDirectory: () => void }).openResultDirectory).toHaveBeenCalledWith('project');
    view.state.blocked = null;
    await view.press('Erneut prüfen');
    expect(step(view)).toBe('confirm');
  });

  it('says that open files stay as they are, and that the test did not see them', async () => {
    const stay = 'Deine eigenen Änderungen im Projektordner bleiben, wie sie sind.', without = 'Der Test lief ohne deine eigenen Änderungen im Projektordner.';
    const plain = await mount({ openFiles: true });
    await plain.press('Übernehmen');
    expect(plain.bar()!.textContent).toContain(stay);
    act(() => plain.unmount());
    const tested = await mount({ openFiles: true, script: 'verify', tests: ['failed', 'passed'] });
    await tested.press('Übernehmen');
    expect(step(tested)).toBe('testFailed'); expect(tested.bar()!.textContent).toContain(without); expect(tested.bar()!.textContent).not.toContain('Sie bleiben');
    await tested.press('Test wiederholen');
    expect(tested.bar()!.textContent).toContain(`„npm run verify“ ist bestanden. ${without} Sie bleiben, wie sie sind.`);
    act(() => tested.unmount());
    const none = await mount({ script: 'verify' });
    await none.press('Übernehmen');
    expect(none.bar()!.textContent).not.toContain('eigenen Änderungen');
  });

  const inTheWay = 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: src/beds.ts.';
  const names = (view: { host: HTMLElement }) => [...view.host.querySelectorAll('.adoption-more li')].map(entry => entry.textContent);
  it('names files that the person went on with while the test was running, instead of calling it failed', async () => {
    const view = await mount({ script: 'verify', api: { reviewCardWorktree: vi.fn(async () => ({ overlap: ['src/beds.ts'] })),
      runIntegrationTest: vi.fn(async () => { view.state.blocked = inTheWay; return { current: false, state: 'passed', outputTail: '' }; }) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('stuck'); expect(names(view)).toEqual(['src/beds.ts']);
    expect(view.bar()!.textContent).toContain('Diese Dateien sind im Projektordner schon anders.');
  });

  it('names files that came in the way at the last click', async () => {
    const view = await mount({ api: { reviewCardWorktree: vi.fn(async () => ({ overlap: ['src/beds.ts'] })),
      attestIntegrationReview: vi.fn(async () => { throw new Error(`Error invoking remote method 'studio:attestIntegrationReview': Error: ${inTheWay}`); }) } });
    await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('stuck'); expect(names(view)).toEqual(['src/beds.ts']); expect(view.calls).not.toContain('adopt');
  });

  it('names files that only the joined result would overwrite', async () => {
    const view = await mount({ blocked: diverged, joined: { state: 'stale', resultHead: null, reason: inTheWay, overlap: ['src/beds.ts'] }, api: { reviewCardWorktree: vi.fn(async () => ({ overlap: [] })) } });
    await view.press('Übernehmen');
    expect(step(view)).toBe('stuck'); expect(names(view)).toEqual(['src/beds.ts']); expect(view.buttons()).toContain('Projektordner öffnen');
  });

  it('still says the reason when the files cannot be read any more', async () => {
    const view = await mount({ blocked: inTheWay, api: { reviewCardWorktree: vi.fn(async () => { throw new Error('gone'); }) } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain(inTheWay); expect(names(view)).toEqual([]);
  });

  it('says it in the language of the person, with the names as they are', () => {
    const several = inTheWay.replace('src/beds.ts', 'a.txt, Notizen/äö.txt, b.txt und 4 weitere');
    expect(coreFailure('de', inTheWay)).toBe(inTheWay);
    expect(coreFailure('en', several)).toBe('The result would overwrite your own changes in the project folder: a.txt, Notizen/äö.txt, b.txt and 4 more.');
    const left = (what: string, files: string) => `${what} wurde nichts, aber diese Dateien im Projektordner sind jetzt anders als vorher: ${files}.`;
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const text of [inTheWay, several, NOT_WRITTEN, NOT_TAKEN_BACK, OPEN_OVERLAP, ...['Übernommen', 'Zurückgenommen'].flatMap(what => [left(what, 'a.txt'), left(what, 'a.txt, b.txt, c.txt und 2 weitere')])])
      expect(coreFailure(language, text), `${language}: ${text}`).not.toMatch(/würde|konnte|weitere|wurde/);
    expect(coreFailure('en', NOT_TAKEN_BACK)).toBe('Git could not write all files into the project folder. A program may be using one of them right now. Nothing was taken back.');
  });

  it('does not repeat an old reason when the card is opened again', async () => {
    const view = await mount({ queue: [row({ state: 'blocked', reason: 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: a.txt.' })] });
    expect(view.buttons()).toEqual(['Übernehmen', 'Nicht mehr vormerken']);
    await view.press('Übernehmen');
    expect(view.calls).toEqual(['prepare']);
    expect(step(view)).toBe('confirm');
  });

  it('passes a card that waits or cannot go on', async () => {
    const view = await mount({ queue: [row({ id: 1, cardId: 'first', state: 'blocked', reason: diverged })] });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('done');
    await view.press('Nicht mehr vormerken', view.host.querySelector('.integration-queue-list')!);
    expect(view.studio.withdrawIntegration).toHaveBeenCalledWith('first');
  });

  it('says so when another card is going in at this moment', async () => {
    const busy = Error('Another card is going into this target branch right now.');
    const view = await mount({ api: { approveIntegration: vi.fn().mockRejectedValueOnce(busy).mockResolvedValue(row({ id: 6, state: 'integrated' })) } });
    await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
    expect(view.bar()!.textContent).toContain('Gerade kommt eine andere Karte ins Projekt.');
    await view.press('Erneut prüfen'); await view.press('Geprüft, jetzt übernehmen');
    expect(step(view)).toBe('done');
  });

  it('shows the reason of a failed step and can try again', async () => {
    const view = await mount({ api: { prepareIntegration: vi.fn().mockRejectedValueOnce(Error('Git target could not be verified.')).mockResolvedValue(row({ id: 6, state: 'ready' })) } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toBe('Das Git-Ziel ließ sich nicht prüfen.');
    await view.press('Erneut prüfen');
    expect(step(view)).toBe('confirm');
  });
});

describe('two states that moved apart', () => {
  it('joins and tests them after the one click, shows the result, and adopts after the one confirmation', async () => {
    const view = await mount({ blocked: diverged, script: 'verify' });
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'join', 'prepare', 'test']);
    expect(view.bar()!.textContent).toContain('Im Projekt kam seitdem Neues dazu. Unten steht, was zusammen herauskommt. „npm run verify“ ist bestanden.');
    expect(view.host.querySelector('.adoption-merge')!.textContent).toContain('+merged beds');
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.calls.slice(5)).toEqual(['review', 'adopt']);
    expect(view.host.querySelector('.adoption-merge')).toBeNull();
  });

  const enter = (view: { host: HTMLElement }, name: string) => act(async () => {
    const field = view.host.querySelector<HTMLInputElement>('.adoption-script input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, name); field.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('warns where a project has no test, and names that in the one answer it takes', async () => {
    const view = await mount({ blocked: diverged, untested: { script: null, others: false } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('Dieses Projekt hat keinen automatischen Test.');
    expect(view.bar()!.querySelector('[data-warning]')!.textContent).toBe('Ob beide Stände zusammen laufen, ist nicht geprüft. Probier es am besten vorher im Ordner aus.');
    expect(view.buttons()).toEqual(['Ohne Test übernehmen', 'Ordner öffnen', 'Abbrechen']);
    // It shows what comes out of both, and the result can be tried in its folder.
    expect(view.host.querySelector('.adoption-merge')!.textContent).toContain('+merged beds');
    await view.press('Ordner öffnen');
    expect(view.studio.openDivergentIntegration).toHaveBeenCalledWith('card');
    await view.press('Ohne Test übernehmen');
    expect(view.studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', confirm: true, withoutTest: true });
    expect(view.bar()!.textContent).toBe('Ins Projekt übernommenZurücknehmen');
  });

  it('does not take a double click for that answer, and nothing happens when the person steps back', async () => {
    const view = await mount({ blocked: diverged, untested: { script: null, others: false } });
    await view.press('Übernehmen');
    expect([...view.bar()!.querySelectorAll('button')].find(button => button.textContent === 'Ohne Test übernehmen')!.disabled).toBe(true);
    await view.press('Abbrechen');
    expect([view.queue(), view.buttons(), view.calls.includes('adopt')]).toEqual([[], ['Übernehmen'], false]);
  });

  it('keeps the warning about credentials next to it', async () => {
    const view = await mount({ blocked: diverged, untested: { script: null, others: false }, shown: diff({ files: [{ ...diff().files[0]!, path: '.env' }] }) });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[data-warning]')!.textContent).toContain('vorher im Ordner aus.„.env“ kann Zugangsdaten enthalten.');
  });

  it('warns the same way when both states met in the folder of the card', async () => {
    const openCardWorktree = vi.fn(async () => undefined);
    const view = await mount({ untested: { script: null, others: false }, api: { openCardWorktree } });
    await view.press('Übernehmen');
    expect(view.buttons()).toEqual(['Ohne Test übernehmen', 'Ordner öffnen', 'Abbrechen']);
    await view.press('Ordner öffnen');
    expect(openCardWorktree).toHaveBeenCalledWith({ projectId: 'project', cardId: 'card' });
  });

  it('lets a person say that one of the other scripts is the test', async () => {
    const view = await mount({ blocked: diverged, untested: { script: null, others: true } });
    await view.press('Übernehmen'); await view.press('Test eintragen');
    expect([step(view), view.buttons()]).toEqual(['script', ['Abbrechen']]);
    await enter(view, 'verify');
    await view.press('Speichern und testen');
    expect(view.bar()!.textContent).toContain('„npm run verify“ ist bestanden.');
    await view.press('Geprüft, jetzt übernehmen');
    expect(view.studio.approveIntegration).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', confirm: true });
  });

  it('asks for the test a project already has, and offers no way around it', async () => {
    const view = await mount({ blocked: diverged, untested: { script: 'test', others: false }, tests: ['failed'] });
    await view.press('Übernehmen');
    expect([step(view), view.buttons()]).toEqual(['script', ['Abbrechen']]);
    expect(view.host.querySelector<HTMLInputElement>('.adoption-script input')!.value).toBe('test');
    await view.press('Speichern und testen');
    expect(view.calls).toEqual(['enqueue', 'prepare', 'join', 'prepare', 'script', 'prepare', 'test']);
    expect(step(view)).toBe('testFailed');
    expect(view.buttons()).not.toContain('Ohne Test übernehmen');
  });

  it('goes on with one click after the app was closed in between, and shows nothing as finished before', async () => {
    const reason = 'The merge is staged. Review and commit it in this integration worktree.';
    const view = await mount({ queue: [row({ state: 'blocked', reason })], merge: attempt({ reason }), script: 'verify' });
    expect(view.buttons()).toEqual(['Übernehmen', 'Nicht mehr vormerken']);
    expect(view.calls).toEqual([]);
    await view.press('Übernehmen');
    expect(step(view)).toBe('confirm');
    expect(view.calls).toEqual(['prepare', 'join', 'prepare', 'test']);
  });

  it('does not join while something else is for the person to do', async () => {
    const view = await mount({ blocked: diverged + ' Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: README.md.', api: { reviewCardWorktree: vi.fn(async () => ({ overlap: ['README.md'] })) } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Diese Dateien sind im Projektordner schon anders.');
    expect(view.calls).toEqual(['enqueue', 'prepare']);
  });

  const reason = 'Resolve the listed conflicts, then stage and commit in this integration worktree.';
  const conflict = { blocked: diverged, joined: { state: 'merging' as const, resultHead: null, conflicts: ['src/menu.ts', 'logo.png'], reason } };
  const list = (view: { host: HTMLElement }) => [...view.host.querySelectorAll('.adoption-more li')].map(entry => entry.textContent);

  it('begins the merge for the agent, which gets the files as a draft and no Git commands to run', async () => {
    const view = await mount({ ...conflict, begun: { whole: [{ path: 'logo.png', from: 'card' }] } });
    await view.press('Übernehmen');
    expect(view.bar()!.querySelector('[role=alert]')!.textContent).toContain('Diese Karte und das Projekt ändern dieselben Stellen.');
    expect(view.bar()!.textContent).toContain('Du schickst ihn selbst ab.');
    expect(list(view)).toEqual(['src/menu.ts', 'logo.png']);
    expect(view.calls).not.toContain('begin');
    await view.press('Vom Agenten lösen lassen');
    expect(view.studio.startCardMerge).toHaveBeenCalledExactlyOnceWith({ cardId: 'card' });
    expect(view.onDraft).toHaveBeenCalledOnce();
    const draft = view.onDraft.mock.calls[0]![0] as string;
    expect(draft).toContain('dieselben Stellen geändert: src/menu.ts.');
    expect(draft).toContain('nur eine Fassung: logo.png (aus der Karte).');
    expect(draft).toContain('„git add“, „git merge“ und „git commit“ sind nicht nötig');
    // The bar says the same as long as the marks are there, and nothing else is offered.
    expect(view.buttons()).toEqual(['Vom Agenten lösen lassen', 'Zusammenführen abbrechen']);
    expect(list(view)).toEqual(['src/menu.ts', 'logo.png (aus der Karte)']);
    expect(view.queue()).toEqual([]);
  });

  it('goes on after the agent, saves with the first click and adopts with the second', async () => {
    const view = await mount({ ...conflict });
    await view.press('Übernehmen'); await view.press('Vom Agenten lösen lassen');
    await view.render(true);
    expect(view.bar()!.textContent).toBe('Der Agent arbeitet noch an dieser Karte.');
    // It stopped with one place left.
    view.state.shown = diff({ open: true, fingerprint: 'f3', merge: { branch: 'main', open: ['src/menu.ts'], whole: [], worked: true } });
    await view.render(false); await view.press('Aktualisieren');
    expect(view.bar()!.querySelector('[data-wrong]')!.textContent).toContain('Hier stehen noch offene Konfliktstellen. So kommt es nicht ins Projekt.');
    expect(view.buttons()).not.toContain('Übernehmen');
    view.state.shown = diff({ open: true, fingerprint: 'f4', merge: { branch: 'main', open: [], whole: [], worked: true } });
    await view.press('Gelöst, weiter');
    expect(view.bar()!.textContent).toContain('Noch nicht im ProjektDer Stand des Projekts ist schon eingearbeitet.');
    expect(view.buttons()).toEqual(['Übernehmen', 'Zusammenführen abbrechen']);
    view.studio.prepareIntegration.mockImplementation(async () => { view.calls.push('prepare'); return row({ state: 'ready', sourceHead: 'd'.repeat(40) }); });
    view.calls.length = 0;
    await view.press('Übernehmen');
    expect(view.studio.saveCardWork).toHaveBeenCalledExactlyOnceWith({ cardId: 'card', fingerprint: 'f4' });
    expect(step(view)).toBe('confirm');
    expect(view.calls).toEqual(['save', 'enqueue', 'prepare']);
  });

  it('answers „Gelöst, weiter“ at once, also when nobody touched the marks yet', async () => {
    const view = await mount({ ...conflict });
    await view.press('Übernehmen'); await view.press('Selbst lösen');
    expect(view.bar()!.querySelector('[data-wrong]')).toBeNull();
    await view.press('Gelöst, weiter');
    expect(view.bar()!.querySelector('[data-wrong]')!.textContent).toContain('Hier stehen noch offene Konfliktstellen. So kommt es nicht ins Projekt.');
    expect(view.studio.previewCardDiff.mock.calls.length).toBeGreaterThan(1);
    // Solved and pressed once more, it goes on.
    view.state.shown = diff({ open: true, fingerprint: 'f4', merge: { branch: 'main', open: [], whole: [], worked: true } });
    await view.press('Gelöst, weiter');
    expect(view.bar()!.querySelector('[data-wrong]')).toBeNull();
    expect(view.buttons()).toContain('Übernehmen');
  });

  it('lets a person solve it in the folder of the card without Git', async () => {
    const openCardWorktree = vi.fn(async () => undefined);
    const view = await mount({ ...conflict, api: { openCardWorktree } });
    await view.press('Übernehmen'); await view.press('Selbst lösen');
    expect(view.onDraft).not.toHaveBeenCalled();
    expect(view.host.querySelector('.adoption-more')!.textContent).toContain('Oder selbst: im Ordner die markierten Stellen bearbeiten und speichern.');
    await view.press('Ordner öffnen');
    expect(openCardWorktree).toHaveBeenCalledWith({ projectId: 'project', cardId: 'card' });
  });

  it('stops the merge at once, or asks first when somebody already worked on it', async () => {
    const merge = { branch: 'main', open: ['src/menu.ts'], whole: [], worked: false };
    const view = await mount({ shown: diff({ open: true, merge }) });
    await view.press('Zusammenführen abbrechen');
    expect(view.studio.stopCardMerge).toHaveBeenCalledExactlyOnceWith({ cardId: 'card' });
    expect(view.buttons()).toEqual(['Übernehmen']);
    view.state.shown = diff({ open: true, fingerprint: 'f5', merge: { ...merge, worked: true } });
    await view.press('Aktualisieren'); await view.press('Zusammenführen abbrechen');
    expect(view.bar()!.textContent).toContain('Was schon gelöst ist, verschwindet dann aus dem Ordner der Karte.');
    expect(view.studio.stopCardMerge).toHaveBeenCalledOnce();
    await view.press('Zurück');
    expect(view.buttons()).toEqual(['Vom Agenten lösen lassen', 'Zusammenführen abbrechen']);
    await view.press('Zusammenführen abbrechen'); await view.press('Zusammenführen abbrechen');
    expect(view.studio.stopCardMerge).toHaveBeenCalledTimes(2);
  });

  it('offers no way back for a merge that an agent committed with open places', async () => {
    const view = await mount({ shown: diff({ open: true, merge: { branch: 'main', open: ['src/menu.ts'], whole: [], worked: true, committed: true } }) });
    expect(view.bar()!.textContent).toContain('Hier stehen noch offene Konfliktstellen. So kommt es nicht ins Projekt.');
    expect(view.buttons()).toEqual(['Vom Agenten lösen lassen']);
  });

  it('says why the merge could not begin or stop, and offers another try', async () => {
    const view = await mount({ ...conflict, api: { startCardMerge: vi.fn().mockRejectedValue(Error('Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.')) } });
    await view.press('Übernehmen'); await view.press('Vom Agenten lösen lassen');
    expect(step(view)).toBe('stuck');
    expect(view.onDraft).not.toHaveBeenCalled();
    expect(view.buttons()).toContain('Erneut prüfen');
  });

  it.each([['marks', { open: ['src/menu.ts'], whole: [] }], ['a file of one side', { open: [], whole: [{ path: 'logo.png', from: 'project' as const }] }]])('does not go on by itself with %s, also when the adoption was begun on another page', async (_, left) => {
    const view = await mount({ goOn: true, shown: diff({ open: true, files: [], merge: { branch: 'main', worked: false, ...left } }) });
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.onGoingOn).toHaveBeenCalledOnce(); });
    expect([step(view), view.calls]).toEqual(['open', []]);
    if (left.whole.length) expect([view.buttons(), list(view)]).toEqual([['Übernehmen', 'Zusammenführen abbrechen'], ['logo.png (aus dem Projekt)']]);
  });

  it('still shows a conflict when the card is opened again', async () => {
    const view = await mount({ queue: [row({ state: 'blocked', reason: diverged })], merge: attempt({ conflicts: ['src/menu.ts'] }) });
    expect(step(view)).toBe('merge');
    expect(view.buttons()).toEqual(['Vom Agenten lösen lassen', 'Selbst lösen', 'Abbrechen']);
    expect(view.calls).toEqual([]);
  });

  it('keeps the folder of a person who is not done yet, and can start over in a new one', async () => {
    const reason = 'The merge is staged. Review and commit it in this integration worktree.';
    const problem = "Error invoking remote method 'studio:joinDivergentIntegration': Error: The integration worktree has unstaged or untracked files. Review them manually.";
    const view = await mount({ queue: [row({ state: 'blocked', reason })], merge: attempt({ reason }), blocked: diverged });
    view.studio.joinDivergentIntegration.mockRejectedValueOnce(Error(problem));
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Im Integrations-Worktree liegen Dateien, die nicht im Staging sind.');
    expect(view.buttons()).toEqual(['Gelöst, weiter', 'Ordner öffnen', 'Neu zusammenführen', 'Abbrechen']);
    await view.press('Neu zusammenführen');
    expect(view.calls).toEqual(['prepare', 'withdraw', 'enqueue', 'prepare', 'join', 'prepare']);
    expect(step(view)).toBe('confirm');
  });

  it.each([
    ['nothing of it is left', null, 'stuck', ['Erneut prüfen', 'Abbrechen']],
    ['only its branch is left', 'The assigned integration worktree is missing. No Git action was retried.', 'merge', ['Neu zusammenführen', 'Abbrechen']],
  ] as const)('never asks whether something is solved where Git could not make a folder and %s', async (_case, missing, kind, buttons) => {
    const reason = 'Der Pfad der Arbeitskopie ist für Git unter Windows zu lang. Branchloom braucht einen kürzeren Speicherort.';
    const view = await mount({ blocked: diverged, ...(missing && { queue: [row({ state: 'blocked', reason: missing })], merge: attempt({ state: 'missing', reason: missing }) }) });
    view.studio.joinDivergentIntegration.mockRejectedValueOnce(Error(`Error invoking remote method 'studio:joinDivergentIntegration': Error: ${reason}`));
    await view.press('Übernehmen');
    expect([step(view), view.buttons()]).toEqual([kind, buttons]);
    expect(view.bar()!.textContent).toContain(reason);
    expect(view.bar()!.textContent).not.toContain('Der alte Ordner bleibt');
  });

  it('starts over when the older folder does not fit any more', async () => {
    const reason = 'The card or the project moved on since both were joined.';
    const view = await mount({ queue: [row({ state: 'blocked', reason })], merge: attempt({ state: 'stale', reason }), joined: { state: 'stale', resultHead: null, reason } });
    await view.press('Übernehmen');
    expect(view.bar()!.textContent).toContain('Der alte Ordner bleibt dabei liegen.');
    expect(view.buttons()).toEqual(['Neu zusammenführen', 'Ordner öffnen', 'Abbrechen']);
  });

  it('names what is too large to show', async () => {
    const view = await mount({ blocked: diverged, script: 'verify', api: { divergentIntegrationDiff: vi.fn(async () => ({ files: 2, diff: '', hidden: ['data/map.json'] })) } });
    await view.press('Übernehmen');
    expect(view.host.querySelector('.adoption-merge')!.textContent).toContain('Zu groß für die Anzeige, sieh diese Dateien im Ordner an:data/map.json');
  });

  it('leaves out what only Git needs, but keeps a removed line that looks like it', () => {
    expect(mergeLines('diff --git a/x.sql b/x.sql\nindex 1..2 100644\n--- a/x.sql\n+++ b/x.sql\n@@ -1 +1 @@\n--- old note\n+new\n')).toEqual([
      { text: 'x.sql', kind: 'file' }, { text: '@@ -1 +1 @@', kind: 'hunk' }, { text: '--- old note', kind: 'removed' }, { text: '+new', kind: 'added' }]);
  });
});

it('leaves the last step to the project setting while another card goes in', async () => {
  const waits = 'Another card is going into this target branch right now.';
  const view = await mount({ automatic: true, script: 'verify', queue: [row({ id: 1, cardId: 'first' })],
    api: { approveIntegration: vi.fn(async () => { throw Error(waits); }) } });
  await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
  expect(step(view)).toBe('released');
  expect(view.bar()!.textContent).toContain('Gerade kommt eine andere Karte in diesen Zielbranch.');
  expect(view.buttons()).toEqual(['Abbrechen']);
  await view.press('Abbrechen');
  expect(view.queue().map(item => item.cardId)).toEqual(['first']);
});

it('goes on with a check when the rules change in the middle of it', async () => {
  let release = () => undefined as void;
  const slow = vi.fn(async () => row({ id: 6, state: 'ready' })).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(row({ id: 6, state: 'ready' })); }));
  const view = await mount({ api: { prepareIntegration: slow } });
  await view.press('Übernehmen');
  const field = view.host.querySelector<HTMLInputElement>('.integration-checks input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'verify'); field.dispatchEvent(new Event('input', { bubbles: true })); });
  await view.press('Testskript speichern');
  await act(async () => release());
  // The first answer knew nothing of the new test.
  await vi.waitFor(async () => { await act(async () => undefined); expect(step(view)).toBe('confirm'); });
  expect(view.calls).toContain('test');
  expect(slow).toHaveBeenCalledTimes(2);
  expect(view.calls.filter(call => call === 'enqueue')).toHaveLength(1);
});

it('does not promise the last step after a reason that will not pass by itself', async () => {
  const changed = 'Card changed since preparation. Prepare again.';
  const view = await mount({ automatic: true, script: 'verify', api: { approveIntegration: vi.fn(async () => { throw Error(changed); }) } });
  await view.press('Übernehmen'); await view.press('Geprüft, jetzt übernehmen');
  expect(step(view)).toBe('stuck');
  await view.press('Erneut prüfen');
  expect(step(view)).toBe('confirm');
});

it.each(['integrated', 'ready'] as const)('adopts the own work after a colleague has worked on the card as well: %s', async state => {
  const view = await mount({ queue: [row({ state, sourceKind: 'member-transfer', transferId: 'c'.repeat(36) })] });
  expect(step(view)).toBe('open');
  await view.press('Übernehmen');
  expect(view.calls).toEqual(expect.arrayContaining(['enqueue', 'prepare']));
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('fills in names and scripts in %s', language => {
  const t = adoptionText(language);
  for (const key of ['open', 'confirm', 'joined', 'passed', 'adopted', 'testing', 'fixDraft', 'order', 'conflicts', 'mergeDiff', 'joinDraftWhole', 'fromCard'] as const) expect(t(key, 'verify')).toContain('verify');
  for (const key of ['joinDraft', 'joinedHere', 'marksLeft'] as const) expect(t(key, 'release')).toContain('release');
  expect(t('joinDraftMarks', 'main', 'src/menu.ts')).toMatch(/src\/menu\.ts.*<<<<<<<.*\|\|\|\|\|\|\|.*=======.*main/);
  expect(t('joinDraftEnd')).toMatch(/git add.*git merge.*git commit/);
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('says in %s what changed since a run, whatever is still known about it', language => {
  const changes = ['new', 'gone', 'changed', 'moved', 'again'] as const;
  const all = (['decision', 'rule', 'design', 'style', 'source', 'project', 'unknown'] as const).flatMap(kind => changes.flatMap(change =>
    [{ kind, change }, { kind, change, text: 'main' }, { kind, change, text: 'main', via: 'direct' as const }, { kind, change, text: 'main', via: 'possible' as const, cards: ['A', 'master'], words: ['b', 'main'] }]));
  for (const item of all) {
    const said = requirementLine(language, item);
    expect(said.text).not.toMatch(/undefined|\{\d\}/);
    expect(said.text.length).toBeGreaterThan(5);
    if (item.text && ['decision', 'rule'].includes(item.kind)) expect(said.text).toContain('main');
    if ('words' in item && item.kind === 'decision') { expect(said.from).toMatch(/A.*master.*b.*main/); expect(said.from).not.toMatch(/undefined|\{\d\}/); }
  }
  // A source that is released again must not read as if it were still withdrawn.
  expect(requirementLine(language, { kind: 'source', change: 'changed' }).text).not.toBe(requirementLine(language, { kind: 'source', change: 'gone' }).text);
  // An edited one is not a new one, and one that only concerns another card now is not gone.
  expect(new Set(changes.map(change => requirementLine(language, { kind: 'decision', change, text: 'main' }).text)).size).toBe(5);
  expect(new Set(changes.map(change => requirementLine(language, { kind: 'rule', change, text: 'main' }).text)).size).toBe(4);
  expect(requirementLine(language, { kind: 'rule', change: 'gone' }).text).not.toBe(requirementLine(language, { kind: 'rule', change: 'new' }).text);
  // Each kind reads differently.
  expect(new Set(all.filter(item => !item.text).map(item => requirementLine(language, item).text)).size).toBeGreaterThanOrEqual(10);
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('calls the main branch the project in %s and names any other branch', language => {
  const t = adoptionText(language);
  for (const key of ['open', 'confirm', 'joined', 'adopted', 'order', 'conflicts', 'mergeDiff', 'joinedHere', 'marksLeft'] as const)
    for (const branch of ['main', 'master']) {
      expect(t(key, branch)).not.toMatch(/main|master|\{0\}/);
      expect(t(key, `${branch}-2`)).toContain(`${branch}-2`);
    }
  expect(t('fromBranch', 'main.ts', 'main')).toContain('main.ts');
  expect(t('fromBranch', 'main.ts', 'main')).not.toBe(t('fromCard', 'main.ts'));
  // The agent works with Git, so its task names the branch.
  expect(t('joinDraft', 'main')).toContain('main');
});
