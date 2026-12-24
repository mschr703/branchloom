// @vitest-environment jsdom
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
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const offered = (host: HTMLElement) => [...host.querySelectorAll<HTMLOptionElement>('.agent-setup-level option')].filter(item => item.value && !item.disabled).map(item => item.value);

it('keeps every level of a card run selectable unless the model is known to lack it', () => {
  const at = (kind: AgentPreset['kind'], model: string | null, effort: ColumnEffort | null) => levelChoices({ kind, model, effort, models, place: 'card-run' });
  expect(at('codex', 'model-a', 'high')).toEqual({ levels: ['low', 'high', 'xhigh'], problem: null });
  expect(at('codex', 'model-a', 'max').problem).toBe('unverified');
  // Codex says nothing about this model, or no model is named. The start decides.
  expect(at('codex', 'model-new', 'max')).toEqual({ levels: [...upToMax, 'ultra'], problem: 'unreported' });
  expect(at('codex', null, null)).toEqual({ levels: [...upToMax, 'ultra'], problem: null });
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
  // A review would refuse what a card run can try.
  expect(at('codex', null, null)).toEqual({ levels: [], problem: 'model' });
  expect(at('codex', 'model-new', 'max').problem).toBe('unverified');
  expect(at('gemini', 'flash', null)).toEqual({ levels: [], problem: 'provider' });
});

it('asks for proof in a card run only when the model is known to lack the level', () => {
  const proof = (profile: AgentPreset, effort: ColumnEffort | '', column?: { model?: string | null; effort?: ColumnEffort | null }, model = '') =>
    levelNeedsProof(profile, { model, effort }, null, models, 'card-run', column);
  expect(proof(agent('Nora', 'codex', 'model-a'), 'max')).toBe(true);
  expect(proof(agent('Nora', 'codex'), 'max')).toBe(false);
  expect(proof(agent('Cleo', 'claude'), 'max')).toBe(false);
  // The step takes its model from the column, or its level.
  expect(proof(agent('Nora', 'codex'), 'max', { model: 'model-a' })).toBe(true);
  expect(proof(agent('Nora', 'codex'), '', { effort: 'max' }, 'model-a')).toBe(true);
  // Nothing of its own: the column answers for its values.
  expect(proof(agent('Nora', 'codex'), '', { model: 'model-a', effort: 'max' })).toBe(false);
});

it('says for each program what an unconfirmed level means, and only once one is chosen', async () => {
  const codex = { models, reload: vi.fn() };
  function Fields({ profile }: { profile: AgentPreset }) {
    const [effort, setEffort] = useState<ColumnEffort | ''>('');
    return <div><AgentModelFields profile={profile} model="" effort={effort} codex={codex} place="card-run" name="Umsetzung" onModel={() => undefined} onEffort={setEffort} /></div>;
  }
  const hints: Record<string, string> = { claude: 'nächste niedrigere', antigravity: 'Fehler', codex: 'erst beim Start' };
  const suggested: Record<string, string[]> = { claude: ['opus', 'sonnet', 'haiku', 'fable'], antigravity: [], codex: ['model-a'] };
  for (const [kind, words] of Object.entries(hints)) {
    const host = await mount(<Fields profile={agent(kind, kind as AgentPreset['kind'])} />);
    const level = host.querySelector('select')!;
    expect(level.getAttribute('aria-label')).toBe('Denkstufe für Umsetzung');
    expect(host.querySelector('.agent-setup-hint')).toBeNull();
    await set(level, 'xhigh');
    expect(host.querySelector('.agent-setup-hint')!.textContent).toContain(words);
    // The names of one program do not belong to another.
    expect([...host.querySelectorAll('datalist option')].map(option => option.getAttribute('value'))).toEqual(suggested[kind]);
  }
});

it('shows what an empty field takes from the column', async () => {
  const host = await mount(<AgentModelFields profile={agent('Nora', 'codex', 'model-b')} model="" effort="" codex={{ models, reload: vi.fn() }} place="card-run"
    column={{ model: 'model-a', effort: 'high' }} onModel={() => undefined} onEffort={() => undefined} />);
  expect(host.querySelector('input')!.placeholder).toBe('model-a (Spalte)');
  expect(host.querySelector('select option')!.textContent).toBe('High (Spalte)');
  expect(offered(host)).toEqual(['low', 'high', 'xhigh']);
  // The column already says what its own level means.
  const claude = await mount(<AgentModelFields profile={agent('Cleo', 'claude')} model="" effort="" codex={{ models: undefined, reload: vi.fn() }} place="card-run"
    column={{ model: 'opus', effort: 'xhigh' }} onModel={() => undefined} onEffort={() => undefined} />);
  expect([claude.querySelector('select option')!.textContent, claude.querySelector('.agent-setup-hint')]).toEqual(['Extra High (Spalte)', null]);
});

it('offers every level without a notice while the local list is still being read', async () => {
  const host = await mount(<AgentModelFields profile={agent('Nora', 'codex', 'model-a')} model="" effort="" codex={{ models: undefined, reload: vi.fn() }} place="card-run"
    onModel={() => undefined} onEffort={() => undefined} />);
  expect([offered(host), host.querySelector('.agent-setup-hint')]).toEqual([[...upToMax, 'ultra'], null]);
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

it('saves every choice for a column at once and holds a Codex level that the model lacks', async () => {
  const updateColumn = vi.fn(async (input: unknown) => input);
  vi.stubGlobal('studio', { codexModels: async () => models, updateColumn });
  const column: Column = { id: 'work', projectId: 'p', name: 'Umsetzung', position: 0, autoStart: false, agentId: 'Nora', model: 'model-old', effort: 'medium' };
  const host = await mount(<ColumnAgentSettings language="de" column={column} agents={[agent('Nora', 'codex'), agent('Cleo', 'claude')]} mutate={async action => action()} />);
  const [who, level] = host.querySelectorAll('select') as unknown as [HTMLSelectElement, HTMLSelectElement];
  const model = host.querySelector('input')!, saved = () => updateColumn.mock.calls.map(([input]) => input);
  expect(level.value).toBe('medium');
  await set(model, 'model-a');
  expect(host.textContent).not.toContain('Noch nicht gespeichert.');
  await act(async () => { model.focus(); model.blur(); });
  expect(host.textContent).toContain('nicht bestätigt');
  expect(host.textContent).toContain('Noch nicht gespeichert.');
  expect(saved()).toEqual([]);
  await set(level, 'xhigh');
  await set(who, 'Cleo');
  expect(saved()).toEqual([{ id: 'work', agentId: 'Nora', autoStart: false, model: 'model-a', effort: 'xhigh' },
    { id: 'work', agentId: 'Cleo', autoStart: false, model: null, effort: null }]);
});

it('keeps a saved step as it is and blocks a new level that its model lacks', async () => {
  const updateDraftWorkflow = vi.fn(async (input: unknown) => input);
  vi.stubGlobal('studio', new Proxy({ codexModels: async () => models, updateDraftWorkflow,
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
  const level = row.querySelectorAll('select')[1]!;
  expect([level.value, submit.disabled]).toEqual(['max', false]);
  const model = row.querySelector<HTMLInputElement>('.agent-setup-model input')!;
  await set(model, 'model-new');
  await set(level, 'medium');
  expect(submit.disabled).toBe(false);
  await set(model, 'model-a');
  expect([row.querySelector('.agent-setup-hint')!.textContent!.includes('nicht bestätigt'), submit.disabled]).toEqual([true, true]);
  // A step that is not part of the route does not hold it up.
  const [first, second] = host.querySelectorAll<HTMLInputElement>('.step-main input');
  await act(async () => { second!.click(); });
  await act(async () => { first!.click(); });
  expect([model.disabled, level.disabled, submit.disabled]).toEqual([true, true, false]);
  await act(async () => { first!.click(); });
  // The second column brings its model along, but only for its own agent.
  const other = host.querySelectorAll('.workflow-step-row')[1]!, otherLevel = other.querySelectorAll('select')[1]!;
  await set(model, 'model-b');
  await set(otherLevel, 'high');
  expect(submit.disabled).toBe(false);
  expect(other.querySelector<HTMLInputElement>('.agent-setup-model input')!.placeholder).toBe('model-a (Spalte)');
  expect([...otherLevel.options].filter(item => !item.disabled).map(item => item.value)).toEqual(['', 'low', 'high', 'xhigh']);
  await set(other.querySelector('select')!, 'Mia');
  expect(other.querySelector<HTMLInputElement>('.agent-setup-model input')!.placeholder).toBe('CLI-Standard');
  await set(otherLevel, 'max');
  expect(submit.disabled).toBe(false);
  await set(other.querySelector('select')!, 'Nora');
  const otherModel = other.querySelector<HTMLInputElement>('.agent-setup-model input')!;
  await set(otherModel, 'model-new');
  await set(otherLevel, 'max');
  expect(submit.disabled).toBe(false);
  await set(otherModel, '');
  expect(submit.disabled).toBe(true);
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
