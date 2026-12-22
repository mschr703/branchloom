import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { DraftTurn } from '../../src/shared/task-draft';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

const MISSING = 'Dazu finde ich im Projekt noch keinen Beleg. Wie heißt die passende Karte oder welche Nummer hat sie?';

function fixture(cards: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-conversation-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic vending game', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const ids = Object.fromEntries(Object.entries(cards).map(([title, description]) =>
    [title, store.createCard({ projectId: project.id, columnId, title, description }).id]));

  /** Earlier messages alternate between the person and the assistant. The last one is the question. */
  async function ask(messages: string | string[], answer: { text?: string; basis?: string; cite?: string }) {
    const calls: PlannerInvocation[] = [];
    const turns = [messages].flat().map((text, index): DraftTurn => ({ role: index % 2 ? 'assistant' : 'user', text }));
    const reply = await discussProject(store, { projectId: project.id, turns }, async call => {
      calls.push({ ...call, stdin: call.stdin! });
      writeFileSync(call.outputPath, JSON.stringify({ answer: answer.text ?? 'Gern.', ...(answer.basis && { basis: answer.basis }),
        citedSourceIds: answer.cite ? ['task:' + ids[answer.cite]] : [], suggestionKind: 'none', suggestionTitle: '',
        suggestionBody: '', suggestionSteps: [] }));
    });
    return { ...reply, prompt: calls[0]?.stdin ?? null };
  }
  return { ask, ids };
}

describe('natural private conversation', () => {
  it.each([
    'Danke, das hilft mir.',
    'ok',
    'Nein, ich meine etwas anderes.',
    'Lass uns über Sounddesign reden.',
    'Kannst du mir beim Namen für ein Getränk helfen?',
    'Was wäre eine gute Idee für ein Crafting-System?',
    'Hast du einen Tipp, wie man Preise gut lesbar macht',
    'Wir wollen in unserem Spiel einen Getränkeautomaten. Worauf sollten wir achten?',
    'Ich möchte in meinem Spiel Limo verkaufen, hilf mir bitte bei der Idee',
    'Wie plant man ein kleines Projekt?',
    'Erklär mir allgemein, was ein Projektplan ist.',
    'Which engine is good for 2D games?',
    'Quel moteur choisir pour un jeu 2D ?',
    'Какой движок лучше для 2D-игры?',
    '推荐一个适合小游戏的引擎',
  ])('answers "%s" in an empty project without asking for a card', async message => {
    const { ask } = fixture();
    const { answer, sources, supplied, prompt } = await ask(message, { basis: 'general' });
    expect(answer).toBe('Allgemein · Gern.');
    expect(sources).toEqual([]);
    expect(supplied).toEqual({ messages: 1, items: [] });
    expect(prompt).toContain(message);
    expect(prompt).not.toMatch(/Synthetic vending game|Sources:/);
  });

  it('offers matching cards for an open question and accepts either a general or a proven answer', async () => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.' });
    const question = 'Welcher Name passt zu einem Getränkeautomat?';
    const general = await ask(question, { text: 'Vielleicht Sprudelbox.', basis: 'general' });
    expect(general.prompt).toContain('Der Preis leuchtet neben dem Münzeinwurf.');
    expect(general.answer).toBe('Allgemein · Vielleicht Sprudelbox.');
    expect(general.sources).toEqual([]);
    const proven = await ask(question, { text: 'Er heißt schon Getränkeautomat.', basis: 'project', cite: 'Getränkeautomat' });
    expect(proven.answer).toBe('Er heißt schon Getränkeautomat.');
    expect(proven.sources.map(source => source.cardId)).toEqual([ids.Getränkeautomat]);
  });

  it.each(['general', 'project', 'missing', undefined])
  ('hides an unproven answer to a clear project question even if the agent calls it "%s"', async basis => {
    const { ask } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.' });
    const reply = await ask('Ist unser Getränkeautomat fertig', { text: 'Alles ist veröffentlicht.', basis });
    expect(reply.prompt).toContain('Der Preis leuchtet neben dem Münzeinwurf.');
    expect(reply.answer).toBe(MISSING);
    expect(reply.sources).toEqual([]);
  });

  it('asks for the card when an open question turns out to need a project fact', async () => {
    const { ask } = fixture();
    const reply = await ask('Wer arbeitet am Automaten?', { text: 'Paul arbeitet daran.', basis: 'missing' });
    expect(reply.prompt).not.toBeNull();
    expect(reply.answer).toBe(MISSING);
  });

  it('continues a general conversation without handing over an earlier project answer', async () => {
    const { ask } = fixture({ Limo: 'SENSOR' });
    const reply = await ask(['Was ist im Projekt geplant?', 'SECRET', 'Welche Farbe wirkt frisch?', 'Allgemein · Hellgrün.', 'Und warum'],
      { text: 'Es erinnert an Minze.', basis: 'general' });
    expect(reply.answer).toBe('Allgemein · Es erinnert an Minze.');
    expect(reply.prompt).toContain('Welche Farbe wirkt frisch?');
    expect(reply.prompt).not.toMatch(/SECRET|SENSOR/);
    expect(reply.supplied).toEqual({ messages: 3, items: [] });
  });

  it('answers a thank-you after a project answer and still knows the card for the next question', async () => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.', Bahnhof: 'Ein Danke ziert das Schild.' });
    const start = ['Was steht auf der Karte Getränkeautomat?', 'Der Preis leuchtet neben dem Münzeinwurf.'];
    const thanks = await ask([...start, 'Super, danke!'], { text: 'Gern geschehen.', basis: 'general' });
    expect(thanks.answer).toBe('Allgemein · Gern geschehen.');
    const next = await ask([...start, 'Super, danke!', thanks.answer, 'Und warum?'],
      { text: 'Die Karte nennt keinen Grund.', basis: 'project', cite: 'Getränkeautomat' });
    expect(next.answer).toBe('Die Karte nennt keinen Grund.');
    expect(next.supplied?.items.map(item => item.cardId)).toEqual([ids.Getränkeautomat]);
  });

  it.each(['Wie funktioniert das?', 'ja, gerne', 'Ein Beispiel bitte'])
  ('keeps the discussed card for "%s" and allows a general explanation', async message => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.', Bahnhof: 'Zwei Gleise.' });
    const reply = await ask(['Was steht auf der Karte Getränkeautomat?', 'Der Preis leuchtet. Soll ich das erklären?', message],
      { text: 'Eine Lampe hinter dem Schild genügt.', basis: 'general' });
    expect(reply.supplied?.items.map(item => item.cardId)).toEqual([ids.Getränkeautomat]);
    expect(reply.answer).toBe('Allgemein · Eine Lampe hinter dem Schild genügt.');
  });

  it.each(['was ist die spielwährung', 'Hey, wer baut eigentlich Spielwährung?', 'Nein, die Spielwährung soll anders heißen'])
  ('looks up the card named in "%s"', async message => {
    const { ask, ids } = fixture({ Spielwährung: 'Eine Münze ist die kleinste Einheit.' });
    const reply = await ask(message, { text: 'Eine Münze.', basis: 'project', cite: 'Spielwährung' });
    expect(reply.sources.map(source => source.cardId)).toEqual([ids.Spielwährung]);
    expect(reply.answer).toBe('Eine Münze.');
  });

  it('labels an answer itself, even if the agent copies the label or invents a basis', async () => {
    const { ask } = fixture({ Limo: 'Zitrone' });
    expect((await ask('Hallo', { text: 'Allgemein · Hallo!', basis: 'general' })).answer).toBe('Allgemein · Hallo!');
    expect((await ask('Limo?', { text: 'Allgemein · Zitrone.', basis: 'project', cite: 'Limo' })).answer).toBe('Zitrone.');
    await expect(ask('Hallo', { text: 'Allgemein · ', basis: 'general' })).rejects.toThrow('invalid answer');
    await expect(ask('Hallo', { basis: 'verified' })).rejects.toThrow('invalid answer');
  });
});

it('requires the basis in the answer format', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-conversation-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  let format: { required: string[]; properties: { basis: unknown } } | undefined;
  await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'Hallo' }] }, async call => {
    format = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8'));
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Hallo!', basis: 'general', citedSourceIds: [], suggestionKind: 'none',
      suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
  });
  expect(format!.required).toContain('basis');
  expect(format!.properties.basis).toEqual({ type: 'string', enum: ['project', 'general', 'missing'] });
});
