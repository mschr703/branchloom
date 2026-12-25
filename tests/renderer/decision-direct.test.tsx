// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionInbox } from '../../src/renderer/components/DecisionInbox';
import { decisionRowText } from '../../src/renderer/components/decision-row-language';
import { isDecision, type KeepDecision, type ProjectDecision } from '../../src/shared/decisions';
import type { LanguagePreference } from '../../src/renderer/language';
import type { MemoryNote, ProjectSnapshot, Workflow } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

const at = '2026-01-01T10:00:00.000Z';
const flow: Workflow = {
  id: 'flow', projectId: 'project', name: 'Kasse umbauen', cardIds: ['card'],
  steps: [{ id: 'one', columnId: 'work', agentId: 'agent', requireApproval: true }],
  state: 'paused', pauseReason: 'approval', currentStep: 0, createdAt: at, updatedAt: at,
};
const column = (id: string, name: string, position: number, autoStart = false) => ({ id, projectId: 'project', name, position, autoStart, agentId: autoStart ? 'agent' : null, model: null, effort: null });
const base: ProjectSnapshot = {
  project: { id: 'project', name: 'Laden', path: '/laden', createdAt: at },
  columns: [column('todo', 'To Do', 0), column('work', 'Arbeit', 1), column('review', 'Review', 2), column('done', 'Done', 3)],
  cards: [{ id: 'card', projectId: 'project', columnId: 'work', title: 'Knopf blau', description: '', priority: 'none', labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Claude Code', kind: 'claude', command: 'claude', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: at },
  runPause: { projectId: 'project', state: 'active' },
} as unknown as ProjectSnapshot;
const note = (id: string, title: string, tags: string[], updatedAt = at): MemoryNote => ({ id, projectId: 'project', title, body: '', tags, links: [], createdAt: updatedAt, updatedAt });

const methods = { show: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(async () => { await clearShown(); HTMLDialogElement.prototype.showModal = methods.show; HTMLDialogElement.prototype.close = methods.close; });

async function page(more: Partial<ProjectSnapshot>, { language = 'de' as LanguagePreference, direct = true, api = {} as object, switchTo = undefined as ProjectSnapshot | undefined } = {}) {
  const studio = {
    reviewInboxItems: vi.fn(async () => ({ items: [], hasMore: false })), agentQuestions: vi.fn(async () => []), cardCriteria: vi.fn(async () => []), requirementConflictBoard: vi.fn(async () => ({ claims: [], conflicts: [], suggestions: [], decisionHistory: [], limited: false, suggestionsLimited: false })),
    setWorkflowState: vi.fn(async () => flow), approvePhaseStart: vi.fn(async () => ({})), moveCard: vi.fn(async () => ({})), setCardArchived: vi.fn(async () => ({})),
    planLimitContinue: vi.fn(async () => ({})), resumeCodexSession: vi.fn(async () => ({})), endLimitWait: vi.fn(async () => ({})),
    queueOutlook: vi.fn(async () => null), codexModels: vi.fn(async () => []), criteriaOverview: vi.fn(async () => ({ open: [], proposals: [], asking: false })),
    // As the main process reads them out of the notes.
    projectDecisions: vi.fn(async () => ({ replaced: [], drafts: [], current: (more.notes ?? []).filter(item => isDecision(item.tags)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ id, title, createdAt }): ProjectDecision => ({ id, kind: 'note', what: title, why: '', at: createdAt, cards: [] })) })),
    keepDecision: vi.fn(async (input: KeepDecision): Promise<ProjectDecision> => ({ id: 'new', kind: 'note', what: input.what, why: input.why, at, cards: [] })), ...api,
  };
  const opened = vi.fn(), noteOpened = vi.fn();
  const Page = () => {
    const [second, setSecond] = useState(false);
    return <>{switchTo && <button onClick={() => setSecond(!second)}>Anderes Projekt</button>}<DecisionInbox snapshot={second ? switchTo! : { ...base, ...more }} onOpenWorkflow={opened} onOpenQueue={opened} onOpenSession={opened} onOpenCard={opened}
    onOpenDiffComment={opened} onOpenQaReport={opened} onAcknowledgeSession={opened} onOpenPlan={opened} onOpenNote={noteOpened}
    mutate={direct ? async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } } : undefined} /></>;
  };
  const host = await show(language, studio, <Page />);
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.trim() === text);
  const click = async (text: string) => { const found = button(text); if (!found) throw new Error(`Kein Knopf „${text}“: ${host.textContent}`); await act(async () => { found.click(); }); };
  const write = (field: string, value: string) => act(async () => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(field)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, studio, opened, noteOpened, button, click, write };
}

describe('deciding right on the page', () => {
  it('names the kind and the thing apart instead of in one long title', async () => {
    const { host } = await page({ workflows: [flow] });
    const row = host.querySelector('.decision-item')!;
    expect(row.querySelector('h3')!.textContent).toBe('Kasse umbauen');
    expect(row.querySelector('.decision-kind')!.textContent).toBe('Schrittfreigabe');
    expect(row.textContent).toContain('Schritt 1 von 1');
    expect(row.textContent).not.toContain('Nächster Schritt');
  });

  it('approves the step that is on screen and no other', async () => {
    const { studio, click, opened } = await page({ workflows: [flow] });
    await click('Schritt freigeben');
    expect(studio.setWorkflowState).toHaveBeenCalledExactlyOnceWith({ id: 'flow', state: 'running', expected: { state: 'paused', currentStep: 0, pauseReason: 'approval', updatedAt: at } });
    expect(opened).not.toHaveBeenCalled();
    await click('Zum Workflow');
    expect(opened).toHaveBeenCalledWith('flow');
  });

  it('says what a new start can repeat before it offers one', async () => {
    const { host, button } = await page({ workflows: [{ ...flow, pauseReason: 'review' }] });
    expect(host.textContent).toContain('Ein Neustart kann Arbeit oder externe Aktionen wiederholen.');
    expect(button('Schritt erneut starten')).toBeTruthy();
  });

  it('leaves a planned step, a paused project and a page without rights to the source', async () => {
    const planned = { ...flow, plan: { runId: 'run', name: 'Plan', task: 'Kasse', after: [], instructions: [] } } as unknown as Workflow;
    expect((await page({ workflows: [planned] })).button('Schritt freigeben')).toBeUndefined();
    await clearShown();
    expect((await page({ workflows: [flow], runPause: { projectId: 'project', state: 'paused' } as never })).button('Schritt freigeben')).toBeUndefined();
    await clearShown();
    const { button } = await page({ workflows: [flow] }, { direct: false });
    expect(button('Schritt freigeben')).toBeUndefined();
    expect(button('Zum Workflow')).toBeTruthy();
    expect(button('Entscheidung festhalten')).toBeUndefined();
  });

  it('approves the start of a card once, for this one arrival', async () => {
    const { host, studio, click } = await page({ phaseWaits: { card: { kind: 'start', columnId: 'work', since: at, entry: 'arrival', agentId: 'agent' } } });
    expect(host.querySelector('.decision-item')!.textContent).toContain('Claude Code startet danach einmal.');
    await click('Freigeben und starten');
    expect(studio.approvePhaseStart).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', cardId: 'card', entry: 'arrival' });
  });

  it('lets a card go on to the column of its rule and says when an agent starts there', async () => {
    const { host, studio, click } = await page({ columns: base.columns.map(item => item.id === 'review' ? column('review', 'Review', 2, true) : item),
      phaseRules: { work: { start: 'none', access: 'profile', next: 'approval', nextColumnId: 'review' } } as never,
      phaseWaits: { card: { kind: 'leave', columnId: 'work', since: at, sessionId: 'run' } } });
    expect(host.querySelector('.decision-item')!.textContent).toContain('Claude Code');
    await click('Freigeben und nach „Review“ verschieben');
    expect(studio.moveCard).toHaveBeenCalledExactlyOnceWith({ id: 'card', columnId: 'review', approval: { cardUpdatedAt: at, sessionId: null } });
  });

  it('decides about a run at its usage limit without opening the card', async () => {
    const { studio, click } = await page({ sessions: [{ id: 'run', projectId: 'project', cardId: 'card', agentId: 'agent', state: 'stopped', startedAt: at, endedAt: at, exitCode: null, output: '',
      limitWait: { program: 'Claude Code', reachedAt: at, resetsAt: null, resumeAt: null, ask: 'weekly', detail: null, waitsForSlot: false } }] as never });
    await click('Jetzt fortsetzen');
    expect(studio.resumeCodexSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 'run' });
  });

  it('opens the switch of the autopilot here and never turns it on by itself', async () => {
    const setProjectQueue = vi.fn();
    const { host, click, opened } = await page({ queue: { ...base.queue, state: 'paused', pauseReason: 'Von dir pausiert.' } }, { api: { setProjectQueue } });
    await click('Automatik fortsetzen');
    expect(host.querySelector('.queue-switch-dialog')).toBeTruthy();
    expect(setProjectQueue).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
  });

  it('archives a card of the manager that nobody wants', async () => {
    const { studio, click } = await page({ managerCards: { card: { because: null, at, held: true } } });
    await click('Karte archivieren');
    expect(studio.setCardArchived).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'card', archived: true }));
    await clearShown();
    // A shared card has its own way with a revision, so it stays at the board.
    expect((await page({ team: { workspaceId: 'team', revisions: {} }, managerCards: { card: { because: null, at, held: true } } })).button('Karte archivieren')).toBeUndefined();
  });

  it('sends a decision once, also when it is pressed twice', async () => {
    let finish = () => undefined as void;
    const setWorkflowState = vi.fn(() => new Promise(resolve => { finish = () => resolve(flow); }));
    const { click, button } = await page({ workflows: [flow] }, { api: { setWorkflowState } });
    await click('Schritt freigeben');
    expect(button('Schritt freigeben')!.disabled).toBe(true);
    await click('Schritt freigeben');
    expect(setWorkflowState).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    expect(button('Schritt freigeben')!.disabled).toBe(false);
  });
});

describe('decisions of a person', () => {
  it('keeps one with its reason in Memory and closes the form', async () => {
    const { host, studio, click, write } = await page({});
    await click('Entscheidung festhalten');
    expect(document.activeElement).toBe(host.querySelector('.own-decision input'));
    await write('.own-decision input', '  Wir bezahlen nur mit Karte. ');
    await write('.own-decision textarea', 'Bargeld kostet zu viel Zeit.');
    await press(host, '.own-decision button[type="submit"]');
    expect(studio.keepDecision).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', what: 'Wir bezahlen nur mit Karte.', why: 'Bargeld kostet zu viel Zeit.', replaces: [], language: 'de' });
    expect(host.querySelector('.own-decision')).toBeNull();
    expect(host.querySelector('[role="status"].own-decision-saved')!.textContent).toContain('Wir bezahlen nur mit Karte.');
  });

  it('keeps the text when saving fails and when the page is left', async () => {
    const keepDecision = vi.fn(async () => { throw new Error('Die Datenbank ist gesperrt.'); });
    const first = await page({}, { api: { keepDecision } });
    await first.click('Entscheidung festhalten');
    await first.write('.own-decision input', 'Wir bleiben bei React.');
    await press(first.host, '.own-decision button[type="submit"]');
    expect(first.host.querySelector<HTMLInputElement>('.own-decision input')!.value).toBe('Wir bleiben bei React.');
    await clearShown();
    const second = await page({});
    expect(second.host.querySelector<HTMLInputElement>('.own-decision input')!.value).toBe('Wir bleiben bei React.');
    await second.click('Abbrechen');
    expect(second.host.querySelector('.own-decision')).toBeNull();
    await clearShown();
    expect((await page({})).host.querySelector('.own-decision')).toBeNull();
  });

  it('leaves it to the part of the team where a team decides', async () => {
    const { host, button } = await page({ team: { workspaceId: 'w1', revisions: {} } });
    expect(host.querySelector('h2')).not.toBeNull();
    expect(button('Entscheidung festhalten')).toBeUndefined();
  });

  it('never carries an unfinished decision over to another project', async () => {
    const other = { ...base, project: { ...base.project, id: 'other', name: 'Garten' } };
    const { host, click, write } = await page({}, { switchTo: other });
    await click('Entscheidung festhalten');
    await write('.own-decision input', 'Nur für den Laden.');
    await click('Anderes Projekt');
    expect(host.querySelector('.own-decision')).toBeNull();
    await click('Entscheidung festhalten');
    expect(host.querySelector<HTMLInputElement>('.own-decision input')!.value).toBe('');
    await click('Abbrechen');
    await click('Anderes Projekt');
    expect(host.querySelector<HTMLInputElement>('.own-decision input')!.value).toBe('Nur für den Laden.');
    await click('Abbrechen');
  });

  it('lists the latest ones in every language of the tag and opens them in Memory', async () => {
    const { host, noteOpened } = await page({ notes: [note('old', 'Alt', ['decision'], '2025-01-01T00:00:00.000Z'), note('new', 'Neu', ['Entscheidung'], '2026-02-01T00:00:00.000Z'), note('other', 'Protokoll', ['notiz'])] });
    const rows = [...host.querySelectorAll('.own-decisions li button')];
    expect(rows.map(row => row.querySelector('strong')!.textContent)).toEqual(['Neu', 'Alt']);
    await act(async () => { (rows[0] as HTMLButtonElement).click(); });
    expect(noteOpened).toHaveBeenCalledExactlyOnceWith('new');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
    const { host, studio, write } = await page({ workflows: [flow], managerCards: { card: { because: null, at, held: true } }, queue: { ...base.queue, state: 'paused' }, notes: [note('one', 'Neu', ['entscheidung'])] }, { language });
    await press(host, '.decision-record');
    expect(leftInGerman(host, language, decisionRowText, ['Kasse umbauen', 'Knopf blau', 'Neu', 'Arbeit'])).toEqual([]);
    await write('.own-decision input', 'X');
    await press(host, '.own-decision button[type="submit"]');
    expect(studio.keepDecision.mock.calls[0]![0]).toMatchObject({ language });
  });
});
