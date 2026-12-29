// @vitest-environment jsdom
import { chooseEffort, effortSlider, effortStops } from './effort-slider';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentModelFields, levelChoices, levelNeedsProof } from '../../src/renderer/components/AgentSetup';
import { projectAgentAssignments } from '../../src/renderer/components/AgentAssignments';
import { ColumnAgentSettings } from '../../src/renderer/components/BoardView';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { AgentPreset, Column, ColumnEffort, ProjectSnapshot } from '../../src/shared/types';

const models = [{ id: 'model-a', efforts: ['low', 'high', 'xhigh'] as ColumnEffort[] }];
const agent = (id: string, kind: AgentPreset['kind'], model: string | null = null): AgentPreset => ({ id, name: id, kind, command: kind, args: [], model, enabled: true });
const upToMax = ['low', 'medium', 'high', 'xhigh', 'max'];

async function mount(node: React.ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value="de">{node}</UiLanguageContext.Provider>));
  return host;
}
const set = (field: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
  if (field instanceof HTMLInputElement && field.type === 'range') return chooseEffort(field, value);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const offered = (host: HTMLElement) => effortStops(effortSlider(host)).slice(1).map(item => item.dataset.level);

it('offers only the levels that this program and model report for card runs', () => {
  const at = (kind: AgentPreset['kind'], model: string | null, effort: ColumnEffort | null) => levelChoices({ kind, model, effort, models, place: 'card-run' });
  expect(at('codex', 'model-a', 'high')).toEqual({ levels: ['low', 'high', 'xhigh'], problem: null });
  expect(at('codex', 'model-a', 'max').problem).toBe('unverified');
  expect(at('codex', 'model-new', 'max')).toEqual({ levels: [], problem: 'unverified' });
  expect(at('codex', null, null)).toEqual({ levels: [], problem: 'model' });
  expect(at('claude', 'opus', 'ultra').problem).toBe('unverified');
  expect(at('claude', 'opus', 'xhigh')).toEqual({ levels: upToMax, problem: 'unreported' });
  expect(at('antigravity', null, null)).toEqual({ levels: upToMax, problem: null });
  expect(at('gemini', 'flash', null)).toEqual({ levels: [], problem: 'provider' });
  expect(at('custom', null, null)).toEqual({ levels: [], problem: 'provider' });
});

it('offers a manager the levels of both programs that can answer', () => {
  const at = (kind: AgentPreset['kind'], model: string | null, effort: ColumnEffort | null) => levelChoices({ kind, model, effort, models });
  // Codex needs a proven level.
  expect(at('codex', 'model-a', 'high')).toEqual({ levels: ['low', 'high', 'xhigh'], problem: null });
  expect(at('codex', null, null)).toEqual({ levels: [], problem: 'model' });
  // Claude Code takes its own levels with any model.
  expect(at('claude', null, 'max')).toMatchObject({ levels: upToMax, problem: 'unreported' });
  expect(at('claude', 'opus', null)).toEqual({ levels: upToMax, problem: null });
  expect(at('gemini', 'flash', null)).toEqual({ levels: [], problem: 'provider' });
});

it('offers a review the levels that both reading reviewers can start', () => {
  const at = (kind: AgentPreset['kind'], model: string | null, effort: ColumnEffort | null) => levelChoices({ kind, model, effort, models, place: 'review' });
  expect(at('claude', null, null)).toEqual({ levels: ['low', 'medium', 'high', 'xhigh'], problem: null });
  expect(at('claude', 'opus', 'high').problem).toBe('unreported');
  expect(at('codex', 'model-a', 'high')).toEqual({ levels: ['low', 'high', 'xhigh'], problem: null });
  // An unknown model has no verified level.
  expect(at('codex', null, null)).toEqual({ levels: [], problem: 'model' });
  expect(at('codex', 'model-new', 'max').problem).toBe('unverified');
  expect(at('gemini', 'flash', null)).toEqual({ levels: [], problem: 'provider' });
});

it('requires a verified level when overriding a model or effort in a card run', () => {
  const proof = (profile: AgentPreset, effort: ColumnEffort | '', column?: { model?: string | null; effort?: ColumnEffort | null }, model = '') =>
    levelNeedsProof(profile, { model, effort }, null, models, 'card-run', column);
  expect(proof(agent('Nora', 'codex', 'model-a'), 'max')).toBe(true);
  expect(proof(agent('Nora', 'codex'), 'max')).toBe(true);
  expect(proof(agent('Cleo', 'claude'), 'max')).toBe(false);
  // The step takes its model from the column, or its level.
  expect(proof(agent('Nora', 'codex'), 'max', { model: 'model-a' })).toBe(true);
  expect(proof(agent('Nora', 'codex'), '', { effort: 'max' }, 'model-a')).toBe(true);
  expect(levelNeedsProof(agent('Nora', 'codex'), { model: 'model-a', effort: '' }, null, undefined, 'card-run', { effort: 'high' })).toBe(true);
  // Nothing of its own: the column answers for its values.
  expect(proof(agent('Nora', 'codex'), '', { model: 'model-a', effort: 'max' })).toBe(false);
});

it('says for each program what an unconfirmed level means, and only once one is chosen', async () => {
  const codex = { models, reload: vi.fn() };
  function Fields({ profile }: { profile: AgentPreset }) {
    const [effort, setEffort] = useState<ColumnEffort | ''>('');
    return <div><AgentModelFields profile={profile} model="" effort={effort} codex={codex} place="card-run" name="Umsetzung" onModel={() => undefined} onEffort={setEffort} /></div>;
  }
  const hints: Record<string, string> = { claude: 'nächste niedrigere', antigravity: 'Fehler' };
  const suggested: Record<string, string[]> = { claude: ['opus', 'sonnet', 'haiku', 'fable'], antigravity: [], codex: ['model-a'] };
  for (const [kind, words] of Object.entries(hints)) {
    const host = await mount(<Fields profile={agent(kind, kind as AgentPreset['kind'])} />);
    const level = effortSlider(host);
    expect(level.getAttribute('aria-label')).toBe('Denkstufe für Umsetzung');
    expect(host.querySelector('.agent-setup-hint')).toBeNull();
    await set(level, 'xhigh');
    expect(host.querySelector('.agent-setup-hint')!.textContent).toContain(words);
    // The names of one program do not belong to another.
    expect([...host.querySelectorAll('.agent-setup-model + datalist option')].map(option => option.getAttribute('value'))).toEqual(suggested[kind]);
  }
});

it('shows what an empty field takes from the column', async () => {
  const host = await mount(<AgentModelFields profile={agent('Nora', 'codex', 'model-b')} model="" effort="" codex={{ models, reload: vi.fn() }} place="card-run"
    column={{ model: 'model-a', effort: 'high' }} onModel={() => undefined} onEffort={() => undefined} />);
  expect(host.querySelector('input')!.placeholder).toBe('model-a (Spalte)');
  expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('High (Spalte)');
  expect(offered(host)).toEqual(['low', 'high', 'xhigh']);
  // The column already says what its own level means.
  const claude = await mount(<AgentModelFields profile={agent('Cleo', 'claude')} model="" effort="" codex={{ models: undefined, reload: vi.fn() }} place="card-run"
    column={{ model: 'opus', effort: 'xhigh' }} onModel={() => undefined} onEffort={() => undefined} />);
  expect([effortSlider(claude).getAttribute('aria-valuetext'), claude.querySelector('.agent-setup-hint')]).toEqual(['Extra High (Spalte)', null]);
});

it('waits for the local list instead of offering unverified levels', async () => {
  const host = await mount(<AgentModelFields profile={agent('Nora', 'codex', 'model-a')} model="" effort="" codex={{ models: undefined, reload: vi.fn() }} place="card-run"
    onModel={() => undefined} onEffort={() => undefined} />);
  expect([offered(host), effortSlider(host).disabled]).toEqual([[], true]);
  expect(host.querySelector('.agent-setup-hint')!.textContent).toContain('werden geprüft');
});

it('keeps a compatible level across partial keystrokes and resets to the named card default', async () => {
  const codex = { models: [...models, { id: 'model-b', efforts: ['high', 'xhigh'] as ColumnEffort[] }], reload: vi.fn() };
  function Fields() {
    const [choice, setChoice] = useState<{ model: string; effort: ColumnEffort | '' }>({ model: 'model-a', effort: 'xhigh' });
    return <AgentModelFields profile={agent('Nora', 'codex')} {...choice} codex={codex} place="card-run"
      column={{ from: 'card', model: 'model-a', effort: 'high' }}
      onModel={(model, effort) => setChoice({ model, effort })} onEffort={effort => setChoice({ ...choice, effort })} />;
  }
  const host = await mount(<Fields />);
  const model = host.querySelector('input')!, slider = effortSlider(host);
  const reset = host.querySelector<HTMLButtonElement>('.effort-reset')!;
  await act(async () => model.focus());
  await set(model, 'model-');
  expect(slider.disabled).toBe(true);
  expect(slider.getAttribute('aria-invalid')).toBe('true');
  await set(model, 'model-b');
  await act(async () => model.blur());
  expect([slider.min, slider.max, slider.step, slider.value]).toEqual(['0', '2', '1', '2']);
  expect(slider.getAttribute('aria-valuetext')).toBe('Extra High');
  expect(reset.getAttribute('aria-label')).toContain('High (Karte)');
  await act(async () => reset.click());
  expect([slider.value, slider.getAttribute('aria-valuetext'), reset.disabled]).toEqual(['0', 'High (Karte)', true]);
});

it('takes no model for an own program and clears a level that a changed profile cannot take', async () => {
  const updateColumn = vi.fn(async (input: unknown) => input);
  vi.stubGlobal('studio', { codexModels: async () => models, updateColumn });
  const column: Column = { id: 'work', projectId: 'p', name: 'Umsetzung', position: 0, autoStart: false, agentId: 'Tool', model: 'model-a', effort: 'high' };
  const host = await mount(<ColumnAgentSettings language="de" column={column} agents={[agent('Tool', 'custom')]} mutate={async action => action()} />);
  expect(host.querySelector('input')!.disabled).toBe(true);
  expect(host.textContent).toContain('Noch nicht gespeichert.');
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Speichern')!.click());
  expect(updateColumn).toHaveBeenCalledExactlyOnceWith({ id: 'work', agentId: 'Tool', autoStart: false, model: null, effort: null });
});

it('saves a column model and its reset in the same update before a new level is selected', async () => {
  const updateColumn = vi.fn(async (input: Partial<Column>) => input);
  vi.stubGlobal('studio', { codexModels: async () => models, updateColumn });
  const column: Column = { id: 'work', projectId: 'p', name: 'Umsetzung', position: 0, autoStart: false, agentId: 'Nora', model: 'model-old', effort: 'medium' };
  function Settings() {
    const [saved, setSaved] = useState(column);
    return <ColumnAgentSettings language="de" column={saved} agents={[agent('Nora', 'codex'), agent('Cleo', 'claude')]}
      mutate={async action => {
        const result = await action();
        setSaved({ ...saved, ...updateColumn.mock.lastCall![0] });
        return result;
      }} />;
  }
  const host = await mount(<Settings />);
  const who = host.querySelector('select')!, level = effortSlider(host);
  const model = host.querySelector('input')!, saved = () => updateColumn.mock.calls.map(([input]) => input);
  expect(level.getAttribute('aria-valuetext')).toBe('Medium · nicht bestätigt');
  await set(model, 'model-a');
  expect(host.textContent).not.toContain('Noch nicht gespeichert.');
  await act(async () => { model.focus(); model.blur(); });
  expect(host.textContent).toContain('nicht bestätigt');
  expect(level.getAttribute('aria-valuetext')).toBe('CLI-Standard');
  expect(saved()).toEqual([{ id: 'work', agentId: 'Nora', autoStart: false, model: 'model-a', effort: null }]);
  await set(level, 'xhigh');
  await set(who, 'Cleo');
  expect(saved().slice(1)).toEqual([{ id: 'work', agentId: 'Nora', autoStart: false, model: 'model-a', effort: 'xhigh' },
    { id: 'work', agentId: 'Cleo', autoStart: false, model: null, effort: null }]);
});

it('keeps saved steps as they are and drops invalid levels when changing models', async () => {
  // jsdom has no modal dialogs. The draft opens in one.
  const methods = ['showModal', 'close'] as const;
  for (const method of methods) Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() {} });
  onTestFinished(() => { for (const method of methods) Reflect.deleteProperty(HTMLDialogElement.prototype, method); });
  const updateDraftWorkflow = vi.fn(async (input: unknown) => input);
  vi.stubGlobal('studio', new Proxy({ codexModels: async () => [...models, { id: 'model-new', efforts: ['medium', 'max'] }, { id: 'model-b', efforts: ['medium'] }], updateDraftWorkflow,
    queueOutlook: async () => ({ width: { cards: 1, set: 1, reason: null }, deviceLimit: null, next: [], waiting: { cards: [], more: false } }) } as Record<string, unknown>, {
    get: (known, key: string) => known[key] ?? (key.startsWith('on') ? () => () => undefined : async () => []),
  }));
  const step = { id: 's', columnId: 'work', agentId: 'Nora', model: 'model-a', effort: 'max' as ColumnEffort, requireApproval: false };
  const host = await mount(<WorkflowView mutate={async action => action()} snapshot={{
    project: { id: 'p', name: 'Atlas', path: 'example', createdAt: '2026-03-01T10:00:00Z' }, agents: [agent('Nora', 'codex'), agent('Mia', 'codex')], sessions: [], notes: [],
    columns: [{ id: 'work', projectId: 'p', name: 'Umsetzung', position: 0, autoStart: false, agentId: 'Nora', model: null, effort: null },
      { id: 'check', projectId: 'p', name: 'Prüfung', position: 1, autoStart: false, agentId: 'Nora', model: 'model-a', effort: null }],
    cards: [{ id: 'c', projectId: 'p', columnId: 'work', title: 'Karte', description: '', position: 0, createdAt: '', updatedAt: '' }],
    workflows: [{ id: 'w', projectId: 'p', name: 'Ablauf', state: 'draft', cardIds: ['c'], steps: [step], currentCard: 0, currentStep: 0, pauseReason: null, createdAt: '2026-03-01T10:00:00Z', updatedAt: '2026-03-01T10:00:00Z' }],
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  } as unknown as ProjectSnapshot} />);
  expect(host.querySelector('.route-step small')!.textContent).toContain('model-a · Max');
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent!.includes('Entwurf bearbeiten') || item.getAttribute('aria-label')?.includes('bearbeiten'))!.click());
  const row = host.querySelector('.workflow-step-row')!, submit = host.querySelector<HTMLButtonElement>('.dialog button[type=submit]')!;
  const level = effortSlider(row);
  expect([level.getAttribute('aria-valuetext'), submit.disabled]).toEqual(['Max · nicht bestätigt', false]);
  const model = row.querySelector<HTMLInputElement>('.agent-setup-model input')!;
  await set(model, 'model-new');
  await set(level, 'medium');
  expect(submit.disabled).toBe(false);
  await set(model, 'model-a');
  expect([row.querySelector('.agent-setup-hint')!.textContent!.includes('nicht bestätigt'), submit.disabled]).toEqual([true, false]);
  expect(level.getAttribute('aria-valuetext')).toBe('CLI-Standard');
  // A step that is not part of the route does not hold it up.
  const [first, second] = host.querySelectorAll<HTMLInputElement>('.step-main input');
  await act(async () => { second!.click(); });
  await act(async () => { first!.click(); });
  expect([model.disabled, level.disabled, submit.disabled]).toEqual([true, true, false]);
  await act(async () => { first!.click(); });
  // The second column brings its model along, but only for its own agent.
  const other = host.querySelectorAll('.workflow-step-row')[1]!, otherLevel = effortSlider(other);
  await set(model, 'model-new');
  await set(level, 'medium');
  await set(model, 'model-b');
  expect(level.getAttribute('aria-valuetext')).toBe('Medium');
  await set(otherLevel, 'high');
  expect(submit.disabled).toBe(false);
  expect(other.querySelector<HTMLInputElement>('.agent-setup-model input')!.placeholder).toBe('model-a (Spalte)');
  expect(effortStops(otherLevel).map(item => item.dataset.level)).toEqual(['', 'low', 'high', 'xhigh']);
  await set(other.querySelector('select')!, 'Mia');
  expect(other.querySelector<HTMLInputElement>('.agent-setup-model input')!.placeholder).toBe('CLI-Standard');
  expect(otherLevel.disabled).toBe(true);
  expect(submit.disabled).toBe(false);
  await set(other.querySelector('select')!, 'Nora');
  const otherModel = other.querySelector<HTMLInputElement>('.agent-setup-model input')!;
  await set(otherModel, 'model-new');
  await set(otherLevel, 'max');
  expect(submit.disabled).toBe(false);
  await set(otherModel, '');
  expect([otherLevel.value, submit.disabled]).toEqual(['0', false]);
  await act(async () => { second!.click(); });
  await act(async () => submit.click());
  expect(updateDraftWorkflow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ steps: [expect.objectContaining({ agentId: 'Nora', model: 'model-b', effort: 'medium' })] }));
});

it('names the level the same way in every overview', () => {
  const column: Column = { id: 'work', projectId: 'p', name: 'Umsetzung', position: 0, autoStart: false, agentId: 'Nora', model: 'model-a', effort: 'xhigh' };
  const shown = projectAgentAssignments({ project: { id: 'p' }, columns: [column], cards: [], sessions: [], workflows: [{ projectId: 'p', name: 'Ablauf', state: 'draft',
    steps: [{ id: 's', columnId: 'work', agentId: 'Nora', model: null, effort: 'max', requireApproval: false }] }] } as unknown as ProjectSnapshot).get('Nora')!;
  expect(shown.map(item => item.detail)).toEqual([expect.stringContaining('model-a · Extra High'), expect.stringContaining('Umsetzung · Max')]);
});
