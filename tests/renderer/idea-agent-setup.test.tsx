// @vitest-environment jsdom
import { chooseEffort, effortSlider, effortStops } from './effort-slider';
import { act, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { IdeaAgentSetup } from '../../src/renderer/components/IdeaAgentSetup';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot, WorkflowAgentSettings } from '../../src/shared/types';

const projectId = 'synthetic-project';
const idea: Idea = {
  id: 'idea-one', projectId, title: 'First thought', body: 'Keep this draft', category: 'idea', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const snapshot = {
  project: { id: projectId, name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'codex-one', name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const current: WorkflowAgentSettings = { agentId: 'codex-one', model: 'existing-model', effort: 'high' };
const empty: WorkflowAgentSettings = { agentId: null, model: null, effort: null };
const other = { ...snapshot.agents[0]!, id: 'codex-two', name: 'Other Codex', command: 'custom-codex' };

function projectSetup(language: LanguagePreference = 'de') {
  const workflowAgentSettings = vi.fn(async (): Promise<WorkflowAgentSettings> => empty);
  const saveWorkflowAgentSettings = vi.fn(async (input: WorkflowAgentSettings) => input);
  const unrelated = vi.fn();
  vi.stubGlobal('studio', {
    workflowAgentSettings, saveWorkflowAgentSettings, detectAgents: unrelated, discussProject: unrelated,
    saveConversationAgent: unrelated, saveDeviceTeamManager: unrelated, agentProgramAction: unrelated,
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const ready = vi.fn();
  const configured = vi.fn();
  const openAgents = vi.fn();
  const escapeChat = vi.fn();
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); });
  function Composer({ agents, active, disabled }: { agents: ProjectSnapshot['agents']; active: boolean; disabled: boolean }) {
    const [available, setAvailable] = useState(false);
    const report = useCallback((value: boolean) => { ready(value); setAvailable(value); }, []);
    return <UiLanguageContext.Provider value={language}>
      <dialog open onKeyDown={event => { if (event.key === 'Escape') escapeChat(); }}>
        <form className="project-chat-compose" onSubmit={event => { event.preventDefault(); unrelated(); }}>
          <textarea defaultValue="Keep my question" disabled={!available} />
          <IdeaAgentSetup context="project" agents={agents} active={active} disabled={disabled}
            onReadyChange={report} onConfigured={() => { configured(); host.querySelector('textarea')?.focus(); }} onOpenAgents={openAgents} />
        </form>
      </dialog>
    </UiLanguageContext.Provider>;
  }
  const render = (agents: ProjectSnapshot['agents'] = snapshot.agents, active = true, disabled = false) => act(async () => {
    root.render(<Composer agents={agents} active={active} disabled={disabled} />);
  });
  const trigger = () => host.querySelector<HTMLButtonElement>('.project-agent-trigger')!;
  const panel = () => host.querySelector<HTMLElement>('.project-agent-picker')!;
  const select = () => panel().querySelector('select')!;
  const open = () => act(async () => trigger().click());
  const save = () => act(async () => panel().querySelector<HTMLButtonElement>('.secondary-button')!.click());
  const choose = (id: string) => act(async () => {
    select().value = id;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { host, render, workflowAgentSettings, saveWorkflowAgentSettings, unrelated, ready, configured,
    openAgents, escapeChat, trigger, panel, select, open, save, choose };
}

it.each([
  ['de', 'Agent auswählen', 'Workflow-Agent für Gespräche'],
  ['en', 'Select an agent', 'Workflow agent for conversations'],
  ['fr', 'Choisir un agent', 'Agent de flux pour les discussions'],
  ['zh-CN', '选择智能体', '对话工作流智能体'],
  ['ru', 'Выбрать агента', 'Агент процесса для чатов'],
] as const)('offers a single action in the %s composer, then just a named settings button after confirmation', async (language, action, heading) => {
  const ui = projectSetup(language);
  await ui.render();
  const form = ui.host.querySelector('form')!;
  expect(form.querySelectorAll('button')).toHaveLength(1);
  expect(ui.trigger().textContent).toBe(action);
  expect(ui.trigger().type).toBe('button');
  expect(ui.trigger().querySelector('svg')).toBeTruthy();
  expect(ui.trigger().getAttribute('aria-expanded')).toBe('false');
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  await ui.open();
  expect(form.contains(ui.panel())).toBe(false);
  expect(ui.panel().getAttribute('role')).toBe('dialog');
  expect(ui.panel().querySelector('strong')?.textContent).toBe(heading);
  expect(ui.trigger().getAttribute('aria-controls')).toBe(ui.panel().id);
  expect(document.activeElement).toBe(ui.select());
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ ...empty, agentId: current.agentId });
  expect(ui.ready).toHaveBeenLastCalledWith(true);
  expect(ui.configured).toHaveBeenCalledOnce();
  expect(ui.ready.mock.invocationCallOrder.at(-1)).toBeLessThan(ui.configured.mock.invocationCallOrder[0]!);
  expect(ui.panel()).toBeNull();
  expect(ui.trigger().matches('form > button.project-chat-recipient')).toBe(true);
  expect(ui.trigger().title).toContain('Local Codex');
  expect(ui.trigger().getAttribute('aria-label')).toBe(ui.trigger().title);
  expect(ui.trigger().textContent).toBe('');
  expect(form.querySelector('textarea')?.value).toBe('Keep my question');
  expect(document.activeElement).toBe(form.querySelector('textarea'));
  expect(ui.unrelated).not.toHaveBeenCalled();
});

it('keeps unsaved choices out of the workflow, dismisses before the chat and follows a small viewport', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockResolvedValue(current);
  vi.stubGlobal('innerWidth', 430);
  vi.stubGlobal('innerHeight', 760);
  await ui.render([...snapshot.agents, other]);
  const rect = vi.spyOn(ui.trigger(), 'getBoundingClientRect').mockReturnValue(new DOMRect(380, 660, 36, 36));
  await ui.open();
  expect(ui.panel().style.bottom).toBe('106px');
  Object.defineProperty(ui.panel(), 'offsetWidth', { configurable: true, value: 340 });
  rect.mockReturnValue(new DOMRect(380, 12, 36, 36));
  window.dispatchEvent(new Event('resize'));
  expect(ui.panel().style.left).toBe('78px');
  expect(ui.panel().style.top).toBe('54px');
  expect(ui.select().value).toBe(current.agentId);
  await ui.choose(other.id);
  const escape = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
  await act(async () => { ui.select().dispatchEvent(escape); });
  expect(escape.defaultPrevented).toBe(true);
  expect(ui.escapeChat).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(ui.trigger());
  expect(ui.panel()).toBeNull();
  await ui.open();
  expect(ui.select().value).toBe(current.agentId);
  await act(async () => { ui.host.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  expect(ui.panel()).toBeNull();
  await ui.open();
  const draft = ui.host.querySelector('textarea')!;
  await act(async () => draft.focus());
  expect(ui.panel()).toBeNull();
  expect(document.activeElement).toBe(draft);
  draft.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(ui.escapeChat).toHaveBeenCalledOnce();
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  expect(ui.configured).not.toHaveBeenCalled();
  expect(ui.unrelated).not.toHaveBeenCalled();
});

it('keeps the active profile on save failure and clears its model only on an explicit switch', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockResolvedValue(current);
  await ui.render([...snapshot.agents, other]);
  await ui.open();
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith(current);
  expect(ui.panel()).toBeNull();
  await ui.open();
  await ui.choose(other.id);
  ui.saveWorkflowAgentSettings.mockRejectedValueOnce(new Error('internal detail'));
  await ui.save();
  expect(ui.panel().querySelector('[role=alert]')?.textContent).toContain('konnte nicht gespeichert werden');
  expect(ui.panel().textContent).not.toContain('internal detail');
  expect(ui.trigger().title).toContain('Local Codex');
  expect(ui.select().value).toBe(other.id);
  expect(ui.configured).toHaveBeenCalledOnce();
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenLastCalledWith({ ...empty, agentId: other.id });
  expect(ui.trigger().title).toContain(other.name);
  expect(ui.configured).toHaveBeenCalledTimes(2);
  expect(ui.unrelated).not.toHaveBeenCalled();
});

it('allows retry and profile setup without treating a missing profile as ready or guessing among several agents', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockRejectedValueOnce(new Error('internal detail'));
  await ui.render([]);
  await ui.open();
  expect(ui.panel().querySelector('[role=alert]')?.textContent).toContain('nicht geladen');
  await act(async () => ui.panel().querySelector<HTMLButtonElement>('button.text-button')!.click());
  expect(ui.panel().textContent).toContain('aktives Profil mit Codex CLI oder Claude Code');
  expect(ui.select()).toBeNull();
  const setup = ui.panel().querySelector<HTMLButtonElement>('.project-agent-open-agents')!;
  expect(document.activeElement).toBe(setup);
  await act(async () => setup.click());
  expect(ui.openAgents).toHaveBeenCalledOnce();
  expect(ui.panel()).toBeNull();
  await ui.render([...snapshot.agents, other, { ...other, id: 'disabled', enabled: false }]);
  await ui.open();
  expect(ui.select().value).toBe('');
  expect(ui.select().querySelector('option[value=disabled]')).toBeNull();
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  expect(ui.unrelated).not.toHaveBeenCalled();
});

it('keeps a confirmed switch after dismissal without taking focus back from another control', async () => {
  const ui = projectSetup();
  let finish!: (value: WorkflowAgentSettings) => void;
  ui.workflowAgentSettings.mockResolvedValue(current);
  ui.saveWorkflowAgentSettings.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await ui.render([...snapshot.agents, other]);
  await ui.open();
  await ui.choose(other.id);
  await ui.save();
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  const outside = document.createElement('button');
  ui.host.querySelector('dialog')!.append(outside);
  await act(async () => outside.click());
  expect(ui.panel()).toBeNull();
  outside.focus();
  await act(async () => finish({ ...empty, agentId: other.id }));
  expect(ui.ready).toHaveBeenLastCalledWith(true);
  expect(ui.trigger().title).toContain(other.name);
  expect(ui.configured).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(outside);
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledOnce();
});

it('closes on leaving the project and ignores late saves without moving focus or repeating a write', async () => {
  const ui = projectSetup();
  let finish!: (value: WorkflowAgentSettings) => void;
  ui.saveWorkflowAgentSettings.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await ui.render();
  await ui.open();
  await ui.save();
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledOnce();
  await ui.render(snapshot.agents, false);
  expect(ui.panel()).toBeNull();
  expect(ui.trigger().disabled).toBe(true);
  await ui.render();
  await act(async () => finish(current));
  expect(ui.trigger().textContent).toBe('Agent auswählen');
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  expect(ui.configured).not.toHaveBeenCalled();
  await ui.open();
  await ui.render(snapshot.agents, true, true);
  expect(ui.panel()).toBeNull();
  expect(ui.trigger().disabled).toBe(true);
  expect(ui.unrelated).not.toHaveBeenCalled();
});

it.each([1, 2])('keeps %i saved note(s) on the workflow agent and rechecks the launcher without running a CLI', async count => {
  const notes = [idea, { ...idea, id: 'idea-two', title: 'Second thought' }];
  const settings = { agentId: 'codex-one', model: 'existing-model', effort: 'high' };
  const workflowAgentSettings = vi.fn().mockResolvedValueOnce({ ...settings, codexStatus: 'missing' })
    .mockResolvedValueOnce({ ...settings, codexStatus: 'found' });
  const api = {
    ideas: async () => notes,
    previewIdeaSelection: vi.fn(async () => ({ projectId, ideas: notes, previewToken: 'a'.repeat(64) })),
    conversationAgent: vi.fn(async () => ({ settings: { agentId: 'separate' }, overrideId: 'separate', workflowId: 'codex-one' })),
    workflowAgentSettings, saveWorkflowAgentSettings: vi.fn(), saveConversationAgent: vi.fn(), detectAgents: vi.fn(),
    agentProgramAction: vi.fn(), discussIdea: vi.fn(), discussIdeaSelection: vi.fn(),
  };
  vi.stubGlobal('studio', api); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  const onOpenAgents = vi.fn();
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const click = (label: string) => act(async () => {
    [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!.click();
  });
  try {
    await act(async () => root.render(<IdeasView snapshot={snapshot}
      mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={vi.fn()} onOpenAgents={onOpenAgents} />));
    expect(workflowAgentSettings).not.toHaveBeenCalled();
    if (count === 1) await click('Weiterdenken');
    else {
      await act(async () => { host.querySelectorAll<HTMLInputElement>('.ideas-note-select input').forEach(input => input.click()); });
      await click('Auswahl prüfen');
      expect(api.previewIdeaSelection).toHaveBeenCalledOnce();
    }
    expect(workflowAgentSettings).toHaveBeenCalledExactlyOnceWith('codex');
    // The field names no agent as long as the chosen one cannot answer. The reason opens above it.
    expect(host.querySelector('.ideas-agent-setup')).toBeNull();
    await click('Agent auswählen');
    const setup = document.querySelector('.project-agent-picker')!;
    expect(setup.textContent).toContain('findet die Codex CLI');
    expect(setup.textContent).toContain('alle lokalen Projekte');
    expect(setup.textContent).toContain('Agenten öffnen');
    expect(setup.querySelector('select')).toBeNull();
    const message = host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message, 'Keep this question');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = host.querySelector<HTMLButtonElement>('.ideas-ask button[type="submit"]')!;
    expect(send.disabled).toBe(true);
    await click('Erneut prüfen');
    expect(workflowAgentSettings).toHaveBeenCalledTimes(2);
    expect(setup.textContent).not.toContain('findet die Codex CLI');
    expect(host.querySelector('.agent-chip')?.textContent).toBe(snapshot.agents[0]!.name);
    expect(send.disabled).toBe(false);
    expect(message.value).toBe('Keep this question');
    for (const action of [api.saveWorkflowAgentSettings, api.saveConversationAgent, api.discussIdea,
      api.discussIdeaSelection, api.agentProgramAction, api.detectAgents, onOpenAgents]) expect(action).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it('allows a separate program path only on explicit selection and keeps launcher checks out of the saved settings', async () => {
  const alternate = { ...snapshot.agents[0]!, id: 'alternate', command: 'my-codex', name: 'Alternate' };
  const workflowAgentSettings = vi.fn().mockResolvedValueOnce({ agentId: null, model: null, effort: null, codexStatus: 'missing' });
  const saveWorkflowAgentSettings = vi.fn(async (value: WorkflowAgentSettings) => value);
  vi.stubGlobal('studio', { workflowAgentSettings, saveWorkflowAgentSettings });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onReadyChange = vi.fn();
  try {
    await act(async () => root.render(<IdeaAgentSetup agents={[...snapshot.agents, alternate]} onReadyChange={onReadyChange} />));
    expect(host.querySelector<HTMLOptionElement>('option[value=codex-one]')?.disabled).toBe(true);
    expect(host.querySelector<HTMLSelectElement>('select')?.value).toBe('alternate');
    expect(host.querySelector('details')?.open).toBe(true);
    expect(effortSlider(host).disabled).toBe(true);
    expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('CLI-Standard');
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.secondary-button')!.click());
    expect(saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: alternate.id, model: null, effort: null });
    expect(onReadyChange).toHaveBeenLastCalledWith(true);
  } finally { await act(async () => root.unmount()); }
});

it('points a first user without an enabled Codex profile to agent setup without starting work', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const onOpenAgents = vi.fn();
  const onReadyChange = vi.fn();
  const saveWorkflowAgentSettings = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
    saveWorkflowAgentSettings,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeaAgentSetup agents={[]} onReadyChange={onReadyChange} onOpenAgents={onOpenAgents} />); });
    expect(host.textContent).toContain('Lege unter „Agenten“ ein aktives Profil mit Codex CLI oder Claude Code an');
    expect(onReadyChange).toHaveBeenCalledWith(false);
    await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(onOpenAgents).toHaveBeenCalledOnce();
    expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('keeps an unsent question when another agent is chosen for a saved note and saves nothing but that choice', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  let settings: WorkflowAgentSettings = { agentId: null, model: null, effort: null };
  const saveWorkflowAgentSettings = vi.fn(async (value: WorkflowAgentSettings) => { settings = value; return settings; });
  const discussIdea = vi.fn(async () => ({ reply: 'A possible next step.', suggestedTitle: '', suggestedBody: '', suggestedCategory: null }));
  const saveIdea = vi.fn();
  const convertIdeaToCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => [idea]), workflowAgentSettings: vi.fn(async () => settings),
    saveWorkflowAgentSettings, discussIdea, saveIdea, convertIdeaToCard,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} />); });
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
        .find((button) => button.textContent?.includes('Weiterdenken'))!.click();
      // The question field takes the focus in the next frame. Any later it would close the choice of the agent again.
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    const message = host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message, 'How should this work?');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = host.querySelector<HTMLButtonElement>('.ideas-ask button[type="submit"]')!;
    expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.agent-chip')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.project-agent-picker .secondary-button')!.click(); });
    expect(saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'codex-one', model: null, effort: null });
    expect(document.querySelector('.project-agent-picker')).toBeNull();
    expect(discussIdea).not.toHaveBeenCalled();
    expect(message.value).toBe('How should this work?');
    expect(send.disabled).toBe(false);
    expect(saveIdea).not.toHaveBeenCalled();
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    await act(async () => { send.click(); });
    expect(discussIdea).toHaveBeenCalledOnce();
    expect(message.value).toBe('');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

const catalog = [{ id: 'model-a', efforts: ['low', 'high', 'xhigh', 'max'] }, { id: 'model-b', efforts: ['low'] }];
/** The same fields as everywhere else, inside the picker of the private chat. */
async function levelSetup(saved: WorkflowAgentSettings, models: unknown = catalog) {
  const ui = projectSetup();
  Object.assign(window.studio, { codexModels: vi.fn(async () => models) });
  ui.workflowAgentSettings.mockResolvedValue(saved);
  await ui.render([...snapshot.agents, other]);
  await ui.open();
  const model = () => ui.panel().querySelector<HTMLInputElement>('.agent-setup-model input')!;
  const level = () => effortSlider(ui.panel());
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model(), value);
    model().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const pick = (value: string) => act(async () => chooseEffort(level(), value));
  const offered = () => effortStops(level()).slice(1).map(option => option.label);
  const button = () => ui.panel().querySelector<HTMLButtonElement>('.secondary-button')!;
  return { ...ui, model, level, type, pick, offered, button, more: () => ui.panel().querySelector('details')! };
}

it('offers the levels that this model has and the chat can use, and saves model and Extra High together', async () => {
  const ui = await levelSetup({ agentId: 'codex-one', model: null, effort: null });
  expect(ui.more().open).toBe(true);
  expect(ui.button().textContent).toBe('Auswahl speichern');
  expect(ui.level().disabled).toBe(true);
  expect(ui.panel().textContent).toContain('Wähle zuerst ein Modell');
  await ui.type('model-a');
  // The chat runs without tools in a launcher that ends at Extra High.
  expect(ui.offered()).toEqual(['Low', 'High', 'Extra High']);
  await ui.pick('xhigh');
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: 'codex-one', model: 'model-a', effort: 'xhigh' });
});

it('needs proof for a new level, but keeps a saved one that cannot be checked today', async () => {
  const saved: WorkflowAgentSettings = { agentId: 'codex-one', model: 'model-a', effort: 'high' };
  const ui = await levelSetup(saved, []);
  expect(ui.level().getAttribute('aria-valuetext')).toBe('High · nicht bestätigt');
  expect(ui.button().disabled).toBe(false);
  await ui.type('model-b');
  expect(ui.panel().textContent).toContain('nicht bestätigt');
  expect(ui.level().disabled).toBe(true);
  expect(ui.level().getAttribute('aria-valuetext')).toBe('CLI-Standard');
  expect(ui.button().disabled).toBe(false);
  await ui.type('model-a');
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ ...saved, effort: null });
});

it('does not carry model and level over to another agent and brings them back with the saved one', async () => {
  const saved: WorkflowAgentSettings = { agentId: 'codex-one', model: 'model-a', effort: 'high' };
  const ui = await levelSetup(saved);
  await ui.choose(other.id);
  expect([ui.model().value, ui.level().value]).toEqual(['', '0']);
  await ui.choose('codex-one');
  expect([ui.model().value, ui.level().getAttribute('aria-valuetext')]).toEqual(['model-a', 'High']);
  await ui.type('model-b');
  await ui.open();
  await ui.open();
  // Closing without saving drops the change.
  expect(ui.model().value).toBe('model-a');
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
});

it('shows model and level directly when first choosing an agent', async () => {
  const ui = await levelSetup(empty);
  await ui.choose('codex-one');
  expect(ui.more().open).toBe(true);
  expect(ui.more().querySelector('summary')!.textContent).toBe('Modell und Denkstufe');
  expect(ui.button().textContent).toBe('Für Gespräche wählen');
});

it('says that the chosen agent is off and answers with it again only after it was switched on here', async () => {
  const ui = projectSetup();
  const saveAgent = vi.fn(async (input: object) => input);
  Object.assign(window.studio, { saveAgent });
  ui.workflowAgentSettings.mockResolvedValue(current);
  const off = { ...snapshot.agents[0]!, name: 'Nora', enabled: false };
  await ui.render([off, other]);
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  await ui.open();
  const gap = () => ui.panel()?.querySelector('.manager-gap');
  expect(gap()?.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet. Schalte ihn ein oder wähle einen anderen.');
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  await act(async () => gap()!.querySelector('button')!.click());
  expect(saveAgent).toHaveBeenCalledExactlyOnceWith({ ...off, enabled: true });
  expect(gap()).toBeFalsy();
  expect(ui.ready).toHaveBeenLastCalledWith(true);
  expect(ui.trigger().title).toContain('Nora');
  expect(ui.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  // The next read of the project is what counts, also when somebody switched the agent off again.
  await ui.render([{ ...off, enabled: true }, other]);
  expect(ui.ready).toHaveBeenLastCalledWith(true);
  await ui.render([{ ...off }, other]);
  expect(ui.ready).toHaveBeenLastCalledWith(false);
});

it('offers a switched off Codex profile where no agent can answer, and names what the others can do', async () => {
  const saveAgent = vi.fn(async (input: object) => input);
  const { host, render } = await notes(saveAgent);
  await render([{ ...snapshot.agents[0]!, name: 'Nora', enabled: false }, { ...other, id: 'kim', name: 'Kim', kind: 'gemini', command: 'gemini' }]);
  expect(host.textContent).toContain('Gemini CLI kann Karten bearbeiten, das hier aber noch nicht übernehmen.');
  expect(host.textContent).not.toContain('Lege unter „Agenten“ ein aktives Profil mit Codex CLI oder Claude Code an');
  expect([...host.querySelectorAll('.manager-gap button')].map(button => button.textContent)).toEqual(['Nora einschalten']);
  await act(async () => host.querySelector<HTMLButtonElement>('.manager-gap button')!.click());
  expect(host.querySelector('.manager-gap')).toBeNull();
  expect(host.querySelector('select')!.value).toBe('codex-one');
});

it('does not call a missing program a changed profile', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockResolvedValue({ ...current, codexStatus: 'missing' } as WorkflowAgentSettings);
  const locateAgents = vi.fn(async () => []);
  Object.assign(window.studio, { locateAgents });
  await ui.render();
  await ui.open();
  expect(ui.panel().textContent).toContain('findet die Codex CLI auf diesem Gerät nicht');
  expect(locateAgents).not.toHaveBeenCalled();
  expect(ui.panel().querySelector('.manager-gap')).toBeNull();
});

async function notes(saveAgent: unknown) {
  vi.stubGlobal('studio', { workflowAgentSettings: vi.fn(async () => empty), saveWorkflowAgentSettings: vi.fn(), saveAgent });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); });
  const render = (agents: ProjectSnapshot['agents']) => act(async () => {
    root.render(<IdeaAgentSetup agents={agents} onReadyChange={() => undefined} />);
  });
  return { host, render };
}

const claude = { ...snapshot.agents[0]!, id: 'claude-one', name: 'Claude Code', kind: 'claude' as const, command: 'claude' };

it('lets Claude Code answer in the project chat with a level of its own and names the program', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockResolvedValue({ ...current, codexStatus: 'found', claudeStatus: 'found' } as WorkflowAgentSettings);
  await ui.render([claude, ...snapshot.agents]);
  // The choice from before stays, although Claude Code comes first in the list.
  expect(ui.trigger().title).toContain('Local Codex über Codex');
  await ui.open();
  expect(ui.select().value).toBe('codex-one');
  await ui.choose(claude.id);
  const level = effortSlider(ui.panel());
  expect(effortStops(level).map(option => option.dataset.level)).toEqual(['', 'low', 'medium', 'high', 'xhigh']);
  await act(async () => chooseEffort(level, 'xhigh'));
  await ui.save();
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: claude.id, model: null, effort: 'xhigh' });
  expect(ui.trigger().title).toContain('Claude Code über Claude Code');
  expect(ui.ready).toHaveBeenLastCalledWith(true);
});

it('names a missing program in the project chat before anything is sent and keeps the other one usable', async () => {
  const ui = projectSetup();
  ui.workflowAgentSettings.mockResolvedValue({ ...empty, agentId: claude.id, codexStatus: 'found', claudeStatus: 'missing' } as WorkflowAgentSettings);
  await ui.render([claude, ...snapshot.agents]);
  expect(ui.ready).toHaveBeenLastCalledWith(false);
  await ui.open();
  expect(ui.panel().textContent).toContain('findet Claude Code auf diesem Gerät nicht');
  expect(ui.select().querySelector<HTMLOptionElement>('option[value=claude-one]')!.disabled).toBe(true);
  await ui.choose('codex-one');
  await ui.save();
  expect(ui.ready).toHaveBeenLastCalledWith(true);
  expect(ui.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ ...empty, agentId: 'codex-one' });
});

it.each([
  ['Codex where both are there', 'found', 'found', 'codex-one', null],
  ['Claude Code where only that is there', 'missing', 'found', 'claude-one', null],
  ['Codex where only that is there', 'found', 'missing', 'codex-one', null],
  ['nothing without a program', 'missing', 'missing', undefined, 'findet weder die Codex CLI noch Claude Code'],
] as const)('suggests %s to somebody who has not chosen yet', async (_, codexStatus, claudeStatus, suggested, hint) => {
  const saveWorkflowAgentSettings = vi.fn();
  vi.stubGlobal('studio', { workflowAgentSettings: vi.fn().mockResolvedValue({ ...empty, codexStatus, claudeStatus }), saveWorkflowAgentSettings });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const context of ['ideas', 'task'] as const) {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<IdeaAgentSetup context={context} agents={[claude, ...snapshot.agents]} onReadyChange={vi.fn()} />));
      expect(host.querySelector('select')?.value).toBe(suggested);
      if (hint) expect(host.textContent).toContain(hint);
      else expect(host.textContent).not.toContain('findet');
      expect(window.studio.workflowAgentSettings).toHaveBeenLastCalledWith('codex');
    } finally { await act(async () => root.unmount()); }
  }
  expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
});
