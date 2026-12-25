import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { agentContext } from '../../src/main/project-agent-context';
import { discussProject } from '../../src/main/project-chat';
import { getProjectChatThread, saveProjectChatThread } from '../../src/main/project-chat-history';
import { StudioStore } from '../../src/main/store';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import type { CodexModel } from '../../src/shared/codex-models';
import type { ProjectChatInput } from '../../src/shared/project-chat';
import type { MissingSetting } from '../../src/shared/setup-hints';
import type { AgentPreset, ColumnEffort } from '../../src/shared/types';

const question = 'Prüf mal die Modellwahl';
const catalog: CodexModel[] = [{ id: 'model-large', efforts: ['low', 'medium', 'high', 'xhigh'] }, { id: 'model-small', efforts: ['low', 'medium'] }, { id: 'model-hidden', efforts: ['low'], hidden: true }];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-agents-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  // Only the invented agents count here, not the profiles that every new installation starts with.
  store.db.prepare('UPDATE agents SET enabled=0').run();
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic night train', path: root });
  const agent = (name: string, more: Partial<Omit<AgentPreset, 'id'>> = {}) =>
    store.saveAgent({ name, kind: 'codex', command: process.execPath, args: ['--profile', 'geheim'], model: null, enabled: true, ...more });
  const nora = agent('Nora', { model: 'model-large' }), tim = agent('Tim', { kind: 'claude' });
  store.saveWorkflowAgentSettings({ agentId: nora.id, model: null, effort: 'medium' });
  const column = (name: string) => store.snapshot(project.id).columns.find(item => item.name === name)!;
  const card = (title: string, columnName: string) => store.createCard({ projectId: project.id, columnId: column(columnName).id, title });
  let minute = 0;
  /** A run that already ended, with the settings that were passed to the program. */
  function run(on: { id: string }, by: AgentPreset, model: string | null, effort: ColumnEffort | null, minutes: number, end: 'exited' | 'failed' | 'stopped' | 'running' | 'broke' = 'exited', mode: 'one-shot' | 'interactive' = 'one-shot') {
    const session = store.createSession({ cardId: on.id, agentId: by.id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: by.name, agentKind: by.kind, mode, configuredModel: model, configuredEffort: effort, profileArgumentCount: 2,
      sources: [], promptDelivery: 'argv', git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } } as Parameters<typeof recordSessionLaunch>[1]);
    if (end === 'running') return;
    store.finishSession(session.id, end === 'broke' ? 'exited' : end, end === 'exited' ? 0 : 1);
    const start = Date.UTC(2027, 0, 2, 8, minute++);
    store.db.prepare('UPDATE sessions SET started_at=?, ended_at=? WHERE id=?').run(new Date(start).toISOString(), new Date(start + minutes * 60_000).toISOString(), session.id);
  }
  const context = (asked = true, models = () => catalog) => agentContext(store, store.snapshot(project.id), asked, models)!;
  const missing: { value: MissingSetting[] } = { value: [] };
  async function ask(message: string | ProjectChatInput, ...answers: { basis: string; cite?: string[]; answer?: string }[]) {
    const prompts: string[] = [];
    const input = typeof message === 'string' ? { projectId: project.id, turns: [{ role: 'user' as const, text: message }] } : message;
    const reply = await discussProject(store, { language: 'de', ...input }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'In Review arbeitet Tim.', basis: next.basis, citedSourceIds: next.cite ?? [], organizeGoal: '', organizeFrom: 'cards', organizeIdeaIds: [],
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [], changeCards: [], changeOld: '', changeTitle: '', changeMark: 'none' }));
    }, async () => missing.value);
    return { ...reply, prompts, agents: JSON.parse(/^Agents: (.*)$/mu.exec(prompts.at(-1)!)?.[1] ?? 'null') as ReturnType<typeof agentContext> | null };
  }
  return { store, project, nora, tim, agent, column, card, run, context, missing, ask };
}

describe('agents, models and levels in the private project chat', () => {
  it('names what each column uses and where the model comes from, without inventing a default', () => {
    const f = fixture(), off = f.agent('Ole', { enabled: false });
    f.store.updateColumn({ id: f.column('Planning').id, agentId: f.nora.id });
    f.store.updateColumn({ id: f.column('Executing').id, agentId: f.nora.id, model: 'model-small', effort: 'medium' });
    f.store.updateColumn({ id: f.column('Review').id, agentId: f.tim.id, effort: 'high', autoStart: true });
    f.store.updateColumn({ id: f.column('Testing').id, agentId: off.id });
    expect(f.context().columns).toEqual([
      { column: 'Planning', agent: 'Nora', program: 'codex', model: 'model-large', modelFrom: 'profile', starts: 'only by hand' },
      { column: 'Executing', agent: 'Nora', program: 'codex', model: 'model-small', level: 'medium', starts: 'only by hand' },
      { column: 'Review', agent: 'Tim', program: 'claude', level: 'high', starts: 'when a card arrives' },
      { column: 'Testing', agent: 'Ole', program: 'codex', problem: 'disabled' },
    ]);
    expect(f.context().manager).toEqual({ agent: 'Nora', program: 'codex', model: 'model-large', modelFrom: 'profile', level: 'medium' });
  });

  it('tells the manager that an assigned agent does not start by itself', async () => {
    const f = fixture();
    f.store.updateColumn({ id: f.column('Planning').id, agentId: f.nora.id });
    const [prompt] = (await f.ask('In welche Spalte gehört die Farbe des Logos?', { basis: 'missing' })).prompts;
    expect(prompt).toContain('An agent that starts only by hand does nothing by itself and is no reason against a column.');
  });

  it('counts active cards with an agent of their own beside the column', () => {
    const f = fixture();
    f.store.updateColumn({ id: f.column('Executing').id, agentId: f.nora.id, model: 'model-small' });
    for (const title of ['Gleis', 'Uhr', 'Schalter']) {
      const { id } = f.card(title, 'Executing');
      if (title !== 'Schalter') setCardAgentChoice(f.store, { projectId: f.project.id, cardId: id, choice: { agentId: f.tim.id, model: null, effort: 'max' } });
      if (title === 'Uhr') f.store.setCardArchived({ id, archived: true });
    }
    expect(f.context().columns).toEqual([{ column: 'Executing', agent: 'Nora', program: 'codex', model: 'model-small', starts: 'only by hand', ownCards: 1 }]);
  });

  it('lists the agents and what their programs take, and only models that this device really knows', () => {
    const f = fixture();
    f.agent('Skript', { kind: 'custom' }); f.agent('Alt', { enabled: false });
    expect(f.context().available).toEqual([
      { agent: 'Nora', program: 'codex', model: 'model-large' }, { agent: 'Skript', program: 'custom', levels: [] }, { agent: 'Tim', program: 'claude', levels: ['low', 'medium', 'high', 'xhigh', 'max'] }]);
    expect(f.context().models).toEqual([{ model: 'model-large', levels: ['low', 'medium', 'high', 'xhigh'] }, { model: 'model-small', levels: ['low', 'medium'] }]);
    // Without a current catalog nothing is guessed.
    expect(f.context(true, () => []).models).toBeUndefined();
  });

  it('sums up ended runs by agent, model and level, and measures only runs that worked alone', () => {
    const f = fixture(), card = f.card('Gleis bauen', 'Executing');
    f.run(card, f.nora, 'model-large', 'high', 10); f.run(card, f.nora, 'model-large', 'high', 30); f.run(card, f.nora, 'model-large', 'high', 20);
    f.run(card, f.nora, 'model-large', 'high', 1, 'exited', 'interactive'); f.run(card, f.nora, 'model-large', 'high', 1, 'failed'); f.run(card, f.nora, 'model-large', 'high', 2, 'stopped'); f.run(card, f.nora, 'model-large', 'high', 2, 'broke');
    f.run(card, f.nora, 'model-large', 'low', 3); f.run(card, f.tim, null, null, 4, 'failed');
    f.run(card, f.tim, null, null, 0, 'running');
    expect(f.context().runs).toEqual([
      { agent: 'Nora', program: 'codex', model: 'model-large', level: 'high', finished: 4, failed: 2, stopped: 1, minutes: 20, last: '2027-01-02' },
      { agent: 'Tim', program: 'claude', failed: 1, last: '2027-01-02' },
      { agent: 'Nora', program: 'codex', model: 'model-large', level: 'low', finished: 1, minutes: 3, last: '2027-01-02' }]);
  });

  it('never hands over programs, arguments, paths or other projects', () => {
    const f = fixture(), other = f.store.createProject({ name: 'Other', path: mkdtempSync(join(tmpdir(), 'branchloom-other-')) });
    onTestFinished(() => rmSync(other.path, { force: true, recursive: true }));
    f.run(f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Fremd' }), f.tim, 'other-model', 'low', 5);
    f.agent('C:\\Users\\anna\\agent', { model: 'C:\\Users\\anna\\model.gguf' });
    const text = JSON.stringify(f.context());
    expect(text).not.toMatch(/geheim|--profile|anna|other-model/u);
    expect(text).not.toContain(JSON.stringify(process.execPath).slice(1, -1));
  });
});

describe('a question about agents and models', () => {
  it('gives the settings, the choices and the runs, and counts an answer about them as supported', async () => {
    const f = fixture();
    f.store.updateColumn({ id: f.column('Review').id, agentId: f.tim.id });
    f.run(f.card('Gleis bauen', 'Review'), f.tim, null, 'high', 10);
    const reply = await f.ask(question, { basis: 'project', cite: ['agents'] });
    expect([reply.answer, reply.basis, reply.unproven, reply.prompts.length]).toEqual(['In Review arbeitet Tim.', 'project', undefined, 1]);
    // The person sees what the answer rests on, although no single card is behind it.
    expect([reply.sources, reply.overview]).toEqual([[], ['agents']]);
    expect(reply.agents).toMatchObject({ columns: [{ column: 'Review', agent: 'Tim' }], runs: [{ agent: 'Tim', finished: 1 }] });
    expect(reply.agents!.available).toHaveLength(2);
    expect(f.store.snapshot(f.project.id).columns.find(item => item.name === 'Review')).toMatchObject({ agentId: f.tim.id, model: null, effort: null });
  });

  it('carries only the columns along when something else is asked, and nothing where no agent is set', async () => {
    const f = fixture();
    expect((await f.ask('Was fehlt noch am Bahnhof?', { basis: 'missing' })).prompts[0]).not.toContain('Agents: ');
    f.store.updateColumn({ id: f.column('Review').id, agentId: f.tim.id });
    expect((await f.ask('Was fehlt noch am Bahnhof?', { basis: 'missing' })).agents).toEqual({ columns: [{ column: 'Review', agent: 'Tim', program: 'claude', starts: 'only by hand' }] });
    // A short follow-up stays with the subject.
    const turns: ProjectChatInput['turns'] = [{ role: 'user', text: question }, { role: 'assistant', text: 'In Review arbeitet Tim.', basis: 'project' }, { role: 'user', text: 'und warum' }];
    expect((await f.ask({ projectId: f.project.id, turns }, { basis: 'missing' })).agents!.available).toHaveLength(2);
  });

  it('keeps what an answer rests on after a restart, each overview once and nothing unknown', async () => {
    const f = fixture(), reply = await f.ask(question, { basis: 'project', cite: ['agents', 'board', 'agents', 'ideas'] });
    expect(reply.overview).toEqual(['board', 'ideas', 'agents']);
    const turns = [{ role: 'user' as const, text: question }, { role: 'assistant' as const, text: reply.answer, basis: reply.basis, sources: [], overview: reply.overview }];
    const { id } = saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns });
    expect(getProjectChatThread(f.store, { projectId: f.project.id, id }).turns[1]!.overview).toEqual(['board', 'ideas', 'agents']);
    for (const overview of [['files'], 'board', ['board', 'board', 'board', 'board', 'board']])
      expect(() => saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns: [turns[0]!, { ...turns[1]!, overview } as never] })).toThrow();
    expect(Object.keys(await f.ask('Danke', { basis: 'talk', answer: 'Gern.' }))).not.toContain('overview');
  });

  it('says that no column uses an agent yet', async () => {
    const reply = await fixture().ask('Welche Agenten arbeiten hier in welcher Spalte?', { basis: 'project', cite: ['agents'], answer: 'Noch keine Spalte hat einen Agenten.' });
    expect(reply.agents).toMatchObject({ columns: [] });
    expect(reply.unproven).toBeUndefined();
  });

  it('keeps the settings out of a question about one run and out of small talk', async () => {
    const f = fixture(), card = f.card('Gleis bauen', 'Review');
    f.store.updateColumn({ id: f.column('Review').id, agentId: f.tim.id });
    expect((await f.ask('Was ist ein Modell?', { basis: 'general' })).prompts[0]).not.toMatch(/Agents: |Tim/u);
    const session = f.store.createSession({ cardId: card.id, agentId: f.tim.id });
    const run = await f.ask({ projectId: f.project.id, run: { cardId: card.id, sessionId: session.id }, turns: [{ role: 'user', text: question }] }, { basis: 'project', cite: ['agents'] }, { basis: 'missing' });
    expect(run.prompts[0]).not.toContain('Agents: ');
    expect(run.prompts).toHaveLength(2);
  });

  it('knows a proven missing setting, with its proof and the place to change it, and may cite it', async () => {
    const f = fixture();
    expect((await f.ask('Kann der Agent das Spiel testen?', { basis: 'missing' })).prompts[0]).not.toContain('Missing settings');
    f.missing.value = [{ kind: 'studio', proof: { source: 'cards', count: 4 } }];
    const reply = await f.ask('Kann der Agent das Spiel testen?', { basis: 'project', cite: ['agents'], answer: 'Noch nicht. Roblox Studio ist hier nicht verbunden.' });
    expect(reply).toMatchObject({ basis: 'project', overview: ['agents'] });
    expect(reply.unproven).toBeUndefined();
    const [, listed] = /^Missing settings: (.*)$/mu.exec(reply.prompts[0]!)!;
    expect(JSON.parse(listed!)).toEqual([{ setting: 'Roblox Studio', means: expect.stringContaining('no game'), shownBy: '4 cards name Roblox', where: expect.stringContaining('settings of this project') }]);
    expect(reply.prompts[0]).toMatch(/You cannot change a setting/);
    // One run is another subject.
    const card = f.card('Gleis bauen', 'Review'), session = f.store.createSession({ cardId: card.id, agentId: f.tim.id });
    expect((await f.ask({ projectId: f.project.id, run: { cardId: card.id, sessionId: session.id }, turns: [{ role: 'user', text: question }] }, { basis: 'missing' })).prompts[0]).not.toContain('Missing settings');
  });
});
