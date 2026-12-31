import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { discussProject, projectChatSources } from '../../src/main/project-chat';
import { searchProjectMemoryIndex } from '../../src/main/project-memory-index';
import { StudioStore } from '../../src/main/store';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-search-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const project = store.createProject({ name: 'Synthetic town', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = (title: string, description = '') => store.createCard({ projectId: project.id, columnId, title, description });
  const find = async (question: string, earlier: string[] = [], continues = false) =>
    (await projectChatSources(store, project.id, question, earlier, continues)).sources;
  return { store, project, card, find };
}

it.each(['Wer arbeitet am Automaten?', 'Wann ist der Automat dran?', 'Leuchtet am Automaten schon etwas?'])
('finds the card behind an everyday word: "%s"', async question => {
  const f = fixture();
  for (let index = 0; index < 40; index++) f.card(`Haus ${index}`, 'Wände, Dach und Tür.');
  const vending = f.card('Getränkeautomat', 'Der Preis leuchtet neben dem Münzeinwurf.');
  expect((await f.find(question)).map(source => source.cardId)).toEqual([vending.id]);
});

it('puts the card that fits the whole question before cards that share one frequent word', async () => {
  const f = fixture();
  for (let index = 0; index < 30; index++) f.card(`Laden ${index}`, 'Der Preis steht im Regal.');
  const vending = f.card('Getränkeautomat', 'Der Preis leuchtet neben dem Münzeinwurf.');
  expect((await f.find('Wo sieht man den Preis am Automaten?'))[0]!.cardId).toBe(vending.id);
});

it('supplies the asked sentence of a long description, the date and the next step', async () => {
  const f = fixture();
  const { id } = f.card('Getränkeautomat', 'Vorbemerkung zur Farbe des Gehäuses. '.repeat(60) +
    'Eine Cola kostet zwei Münzen. Sie fällt unten in die Klappe. ' + 'Nachbemerkung zur Lüftung. '.repeat(60));
  f.store.updateCard({ id, plannedDueDate: '2027-02-01', nextStep: 'Klappe zeichnen' });
  const [source] = await f.find('Was kostet eine Cola am Automaten und wann ist er dran?');
  expect(source!.snippet).toContain('Eine Cola kostet zwei Münzen. Sie fällt unten in die Klappe.');
  expect(source!.snippet).toContain('2027-02-01');
  expect(source!.snippet).toContain('Klappe zeichnen');
  expect(source!.snippet.length).toBeLessThanOrEqual(1_500);
  const [direct] = await f.find('Was kostet eine Cola bei #' + id.slice(0, 8) + '?');
  expect(direct!.snippet).toContain('Eine Cola kostet zwei Münzen.');
});

it('keeps an earlier topic for a short follow-up question and finds archived work', async () => {
  const f = fixture();
  f.card('Bahnhof', 'Zwei Gleise und eine Uhr.');
  const vending = f.card('Getränkeautomat', 'Der Preis leuchtet neben dem Münzeinwurf.');
  expect((await f.find('Und bis wann?', ['Wer arbeitet am Automaten?'], true)).map(source => source.cardId)).toEqual([vending.id]);
  f.store.setCardArchived({ id: vending.id, archived: true });
  expect(await f.find('War der Automat schon fertig?')).toEqual([expect.objectContaining({ cardId: vending.id, archived: true })]);
});

it('shows and supplies a description without hidden control characters', async () => {
  const f = fixture();
  f.card('Getränkeautomat', 'Der Preis\u202e leuchtet\u2066 neben\n- dem Münzeinwurf.');
  expect((await f.find('Wo steht der Preis?'))[0]!.snippet).toBe('Der Preis leuchtet neben - dem Münzeinwurf.');
});

it('finds a card by its label and knows its priority', async () => {
  const f = fixture();
  f.card('Bahnhof', 'Zwei Gleise und eine Uhr.');
  const { id } = f.card('Laterne', 'Warmes Licht am Weg.');
  f.store.updateCard({ id, labels: ['Dorfplatz'], priority: 'high' });
  expect((await f.find('Was gehört zum Dorfplatz?')).map(source => source.cardId)).toEqual([id]);
  expect((await f.find('Wie wichtig sind die Laternen?'))[0]!.snippet).toContain('Priorität: high');
});

it('screens the full text before the catalogue, direct lookup and index can excerpt it', async () => {
  const f = fixture();
  const hidden = f.card('Wartehalle', 'Bahnhofsgeheimnis ' + 'Sitzbank. '.repeat(1900) + 'token: synthetic-data');
  const link = 'https://trello.com/c/AbCdEf12/13-beispiel';
  const safe = f.card('Hafen', 'Fischmarkt ' + link + ' morgens.');
  for (const q of ['Überblick über alle Karten', 'Wo ist das Bahnhofsgeheimnis?', 'Was ist im Projekt offen?',
    'Was steht auf ' + hidden.id + '?', 'Wo ist der Fischmarkt?']) {
    const sources = JSON.stringify(await f.find(q));
    expect(sources).not.toContain('Bahnhofsgeheimnis');
    expect(sources).not.toContain('synthetic-data');
    expect(sources).not.toContain('trello.com');
    expect(sources).not.toContain('AbCdEf12');
  }
  expect((await f.find('Wo ist der Fischmarkt?'))[0]!.snippet).toContain('morgens');
  expect(f.store.card(safe.id).description).toContain(link);
});

it('still stops before the model when a matching card holds a recognizable secret', async () => {
  const f = fixture();
  f.card('Getränkeautomat', `-----BEGIN ${'PRIVATE'} KEY-----\nsynthetic\n-----END ${'PRIVATE'} KEY-----`);
  const agent = f.store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  f.store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
  const run = vi.fn();
  await expect(discussProject(f.store, { projectId: f.project.id, turns: [{ role: 'user', text: 'Was steht auf der Karte Getränkeautomat?' }] }, run))
    .rejects.toThrow('Modellübergabe gesperrt');
  expect(run).not.toHaveBeenCalled();
});

it('leaves places for code and commits beside many matching cards', async () => {
  const f = fixture();
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args],
    { cwd: f.project.path, stdio: 'ignore' });
  mkdirSync(join(f.project.path, 'src'));
  writeFileSync(join(f.project.path, 'src', 'vending.ts'), 'export const automat = "Automat";\n');
  git('init', '-q');
  git('add', 'src');
  git('commit', '-qm', 'Automat ergänzen');
  for (let index = 0; index < 20; index++) f.card(`Automat ${index}`, 'Automat für das Dorf.');
  const sources = await f.find('Wo steckt der Automat im Code?');
  expect(sources.length).toBeLessThanOrEqual(8);
  expect(new Set(sources.map(source => source.kind))).toEqual(new Set(['task', 'commit', 'code']));
});

/** The same thing in a run, in a file and in a commit. `detail` is what stands beside it. */
async function recorded(detail: string, title = 'Bild im Spiel') {
  const f = fixture(), { path } = f.project;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.safecrlf=false', ...args], { cwd: path, stdio: 'ignore' });
  mkdirSync(join(path, 'docs'));
  writeFileSync(join(path, 'docs', 'kamera.md'), `In der Datei steht die Kamera neben ${detail} beschrieben.\n`);
  git('init', '-q');
  git('add', 'docs');
  git('commit', '-qm', `Commit holt die Kamera aus ${detail}`);
  const agent = f.store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  f.store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
  const run = f.store.createSession({ cardId: f.card(title).id, agentId: agent.id });
  f.store.db.prepare('UPDATE sessions SET output=? WHERE id=?').run(`Im Bericht folgt die Kamera der Figur. Siehe ${detail} dazu.`, run.id);
  f.store.finishSession(run.id, 'exited', 0);
  let prompt = '';
  const question = 'Was steht in Bericht, Datei und Commit?';
  const reply = await discussProject(f.store, { projectId: f.project.id, turns: [{ role: 'user', text: question }] }, async call => {
    prompt = call.stdin!;
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Sie folgt der Figur.', basis: 'project', organizeGoal: '', citedSourceIds: ['conversation:' + run.id],
      suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
  });
  return { prompt, reply, run, found: await f.find(question) };
}

/** Put together here, because no file of this repository may hold such a path. */
const inHome = (start: string, file: string, by = '/') => [start, 'beispiel', 'spiel', file].join(by);
it.each([inHome('C:/Users', 'kamera.lua'), inHome('C:\\Users', 'kamera.lua', '\\'), inHome('/home', 'kamera.lua')])
('answers from a run, a file and a commit that name %s, and leaves out whose folder it is', async path => {
  const { prompt, reply, found } = await recorded(path);
  for (const text of ['Im Bericht folgt die Kamera', 'In der Datei steht die Kamera', 'Commit holt die Kamera']) expect(prompt).toContain(text);
  expect(prompt).toContain('kamera.lua');
  expect(prompt).not.toContain('beispiel');
  expect(prompt).not.toContain('An empty excerpt');
  expect(new Set(found.map(source => source.kind))).toEqual(new Set(['conversation', 'commit', 'code']));
  expect(reply.sources[0]!.snippet).toContain('Im Bericht folgt die Kamera');
});

it('keeps back what a run, a file and a commit say beside an access key, and still answers', async () => {
  const key = 'ghp_' + 'a1B2'.repeat(9), { prompt, reply, run, found } = await recorded(key, 'Bild mit ' + key);
  for (const text of [key, 'Im Bericht folgt die Kamera', 'In der Datei steht die Kamera', 'Commit holt die Kamera']) expect(prompt).not.toContain(text);
  // The manager can say that there is something it does not know. A commit has no other name than its text.
  expect(found.map(({ kind, snippet }) => ({ kind, snippet })).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([{ kind: 'code', snippet: '' }, { kind: 'conversation', snippet: '' }]);
  expect(prompt).toContain('An empty excerpt');
  expect(reply.sources.map(source => source.sessionId)).toEqual([run.id]);
});

const houses = (count: number) => 'Haus Weg Tor Dach Wand '.repeat(9).split(' ').slice(0, count).join(' ');
it.each([
  ['a path before the word', `${inHome('C:/Users', 'bild.lua')} ${houses(4)} Kamera`, '…beispiel/spiel/bild.lua'],
  ['a key before the word', `ghp_${'a1B2'.repeat(9)} ${houses(7)} Kamera`, '…' + 'a1B2'.repeat(9)],
  ['a path behind the word', `Kamera ${houses(6)} ${inHome('C:/Users', 'bild.lua')}`, 'C:/Users/beispiel…'],
])('leaves out %s where the search cut it in half', async (_, part, rest) => {
  const f = fixture();
  const agent = f.store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const run = f.store.createSession({ cardId: f.card('Bild im Spiel').id, agentId: agent.id });
  f.store.db.prepare('UPDATE sessions SET output=? WHERE id=?').run(`${houses(30)} ${part} ${houses(30)}`, run.id);
  f.store.finishSession(run.id, 'exited', 0);
  const [cut] = searchProjectMemoryIndex(f.store, { projectId: f.project.id, query: 'Kamera' }).hits;
  expect(cut!.snippet).toContain(rest);
  expect((await f.find('Was macht die Kamera?')).map(source => source.snippet)).toEqual([cut!.snippet.replace(rest, '…')]);
});
