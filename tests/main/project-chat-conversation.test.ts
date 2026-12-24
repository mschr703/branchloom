import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { ProjectChatInput } from '../../src/shared/project-chat';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

const UNPROVEN = 'Das konnte ich nicht an deinen Karten belegen. Frag gern noch einmal oder nenne mir die Karte.';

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
    const turns = [messages].flat().map((text, index): ProjectChatInput['turns'][number] => ({ role: index % 2 ? 'assistant' : 'user', text }));
    const reply = await discussProject(store, { projectId: project.id, turns }, async call => {
      calls.push({ ...call, stdin: call.stdin! });
      writeFileSync(call.outputPath, JSON.stringify({ answer: answer.text ?? 'Gern.', basis: answer.basis ?? 'talk', organizeGoal: '',
        citedSourceIds: answer.cite ? ['task:' + ids[answer.cite]] : [], suggestionKind: 'none', suggestionTitle: '',
        suggestionBody: '', suggestionSteps: [] }));
    });
    return { ...reply, prompt: calls[0]?.stdin ?? null };
  }
  return { ask, ids };
}

const detailed = (prompt: string | null) => (JSON.parse(/^Sources: (.*)$/mu.exec(prompt!)![1]!) as { id: string }[]).map(source => source.id);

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
  ])('answers "%s" in an empty project in its own words and without a warning', async message => {
    const { ask } = fixture();
    const { answer, basis, unproven, sources, supplied, prompt } = await ask(message, { basis: 'general' });
    expect({ answer, basis, unproven }).toEqual({ answer: 'Gern.', basis: 'general', unproven: undefined });
    expect(sources).toEqual([]);
    expect(supplied).toEqual({ messages: 1, items: [] });
    expect(prompt).toContain(message);
  });

  it.each(['Hey', 'Danke!', 'Wie funktioniert ein Inventar?', 'Erklär mir allgemein, was ein Projektplan ist.', 'What is an inventory?', 'Was ist ein Kanban-Board?', 'What is a Kanban board?'])
  ('hands over nothing about the project for "%s"', async message => {
    const { ask } = fixture({ Limo: 'SENSOR' });
    const { answer, prompt } = await ask(message, { basis: 'general' });
    expect(answer).toBe('Gern.');
    expect(prompt).not.toMatch(/Synthetic vending game|SENSOR|Limo|Board:|Sources:/);
  });

  it('is told to name the column first when somebody asks where something is, and to admit plainly what it does not know', async () => {
    const { ask } = fixture({ Limo: 'Der Automat bleibt nach dem dritten Kauf stehen.' });
    const { prompt } = await ask('Wo liegt der Fehler mit der Limo gerade?', { basis: 'project', cite: 'Limo' });
    expect(prompt).toContain('begin with the column of its card');
    expect(prompt).toContain('What you do not know, say in short everyday words');
  });

  it('is told where a card with an open decision belongs, and that the current column is no answer', async () => {
    const { ask } = fixture({ Limo: 'Rot oder Gelb? Das ist noch nicht entschieden.' });
    const { prompt } = await ask('In welche Spalte gehört die Limo?', { basis: 'project', cite: 'Limo' });
    expect(prompt).toContain('do not settle for the one where it lies');
    expect(prompt).toContain('A card that still needs a decision fits a column for planning, unless a purpose says otherwise.');
  });

  it('offers matching cards for an open question and accepts either a general or a proven answer', async () => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.' });
    const question = 'Welcher Name passt zu einem Getränkeautomat?';
    const general = await ask(question, { text: 'Vielleicht Sprudelbox.', basis: 'general' });
    expect(general.prompt).toContain('Der Preis leuchtet neben dem Münzeinwurf.');
    expect(general).toMatchObject({ answer: 'Vielleicht Sprudelbox.', basis: 'general' });
    expect(general.sources).toEqual([]);
    const proven = await ask(question, { text: 'Er heißt schon Getränkeautomat.', basis: 'project', cite: 'Getränkeautomat' });
    expect(proven.answer).toBe('Er heißt schon Getränkeautomat.');
    expect(proven.sources.map(source => source.cardId)).toEqual([ids.Getränkeautomat]);
  });

  it('hides an unproven claim about the project and marks every other answer to a clear project question', async () => {
    const { ask } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.' });
    const question = 'Ist unser Getränkeautomat fertig';
    const claim = await ask(question, { text: 'Alles ist veröffentlicht.', basis: 'project' });
    expect(claim.prompt).toContain('Der Preis leuchtet neben dem Münzeinwurf.');
    expect(claim).toMatchObject({ answer: UNPROVEN, unproven: true, sources: [] });
    for (const basis of ['general', 'talk'])
      expect(await ask(question, { text: 'Automaten brauchen oft lange.', basis })).toMatchObject({ answer: 'Automaten brauchen oft lange.', unproven: true });
    const missing = await ask(question, { text: 'Auf der Karte steht nichts über einen Abschluss.', basis: 'missing' });
    expect(missing).toMatchObject({ answer: 'Auf der Karte steht nichts über einen Abschluss.', basis: 'missing' });
    expect(missing.unproven).toBeUndefined();
  });

  it('continues a general conversation without handing over an earlier project answer', async () => {
    const { ask } = fixture({ Limo: 'SENSOR' });
    // This label comes from a conversation that an earlier version saved.
    const reply = await ask(['Was ist im Projekt geplant?', 'SECRET', 'Welche Farbe wirkt frisch?', 'Allgemein · Hellgrün.', 'Und warum'],
      { text: 'Es erinnert an Minze.', basis: 'general' });
    expect(reply.answer).toBe('Es erinnert an Minze.');
    expect(reply.prompt).toContain('Welche Farbe wirkt frisch?');
    expect(reply.prompt).not.toMatch(/SECRET|SENSOR/);
    expect(reply.supplied).toEqual({ messages: 3, items: [] });
  });

  it('answers a thank-you after a project answer and still knows the card for the next question', async () => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.', Bahnhof: 'Ein Danke ziert das Schild.' });
    const start = ['Was steht auf der Karte Getränkeautomat?', 'Der Preis leuchtet neben dem Münzeinwurf.'];
    const thanks = await ask([...start, 'Super, danke!'], { text: 'Gern geschehen.', basis: 'talk' });
    expect(thanks.answer).toBe('Gern geschehen.');
    const next = await ask([...start, 'Super, danke!', thanks.answer, 'Und warum?'],
      { text: 'Die Karte nennt keinen Grund.', basis: 'project', cite: 'Getränkeautomat' });
    expect(next.answer).toBe('Die Karte nennt keinen Grund.');
    expect(detailed(next.prompt)).toEqual(['task:' + ids.Getränkeautomat]);
  });

  it.each(['Wie funktioniert das?', 'ja, gerne', 'Ein Beispiel bitte'])
  ('keeps the discussed card for "%s" and allows a general explanation', async message => {
    const { ask, ids } = fixture({ Getränkeautomat: 'Der Preis leuchtet neben dem Münzeinwurf.', Bahnhof: 'Zwei Gleise.' });
    const reply = await ask(['Was steht auf der Karte Getränkeautomat?', 'Der Preis leuchtet. Soll ich das erklären?', message],
      { text: 'Eine Lampe hinter dem Schild genügt.', basis: 'general' });
    expect(detailed(reply.prompt)).toEqual(['task:' + ids.Getränkeautomat]);
    expect(reply).toMatchObject({ answer: 'Eine Lampe hinter dem Schild genügt.', basis: 'general' });
  });

  it.each(['was ist die spielwährung', 'Hey, wer baut eigentlich Spielwährung?', 'Nein, die Spielwährung soll anders heißen'])
  ('looks up the card named in "%s"', async message => {
    const { ask, ids } = fixture({ Spielwährung: 'Eine Münze ist die kleinste Einheit.' });
    const reply = await ask(message, { text: 'Eine Münze.', basis: 'project', cite: 'Spielwährung' });
    expect(reply.sources.map(source => source.cardId)).toEqual([ids.Spielwährung]);
    expect(reply.answer).toBe('Eine Münze.');
  });

  it('drops a copied label and refuses an answer without a known basis', async () => {
    const { ask } = fixture({ Limo: 'Zitrone' });
    expect((await ask('Hallo', { text: 'Allgemein · Hallo!', basis: 'talk' })).answer).toBe('Hallo!');
    expect((await ask('Limo?', { text: 'Allgemein · Zitrone.', basis: 'project', cite: 'Limo' })).answer).toBe('Zitrone.');
    await expect(ask('Hallo', { text: 'Allgemein · ', basis: 'talk' })).rejects.toThrow('invalid answer');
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
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Hallo!', basis: 'talk', organizeGoal: '', citedSourceIds: [], suggestionKind: 'none',
      suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
  });
  expect(format!.required).toEqual(expect.arrayContaining(['basis', 'organizeGoal']));
  expect(format!.properties.basis).toEqual({ type: 'string', enum: ['project', 'general', 'talk', 'missing'] });
});
