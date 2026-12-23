import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import { saveIdea } from '../../src/main/ideas';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import type { ProjectChatInput, ProjectChatReply } from '../../src/shared/project-chat';

const liveIt = process.env.JARVIS_STUDIO_LIVE_CODEX === '1' ? it : it.skip;

liveIt('answers from a synthetic card with a real read-only CLI call', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-project-chat-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    const project = store.createProject({ name: 'Synthetic review project', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Review preview FERN-42', description: 'The desktop preview is done. Mobile QA is open.' });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const answer = await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'What is the status of review preview FERN-42?' }] });
    expect(answer.answer).toMatch(/mobile/i);
    expect(answer.sources.some((source) => source.cardId === card.id)).toBe(true);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 120_000);

/** Everything in this project is invented. The cards mix work, explanations and open questions on purpose. */
const vending = [
  ['Getränkeautomat', 'Der Preis leuchtet neben dem Münzeinwurf. Man kauft Cola, Wasser und Saft.'],
  ['Inventar', 'Jede Figur trägt zehn Plätze. Gleiche Gegenstände liegen bis zu fünfmal auf einem Platz.'],
  ['Bahnhof', 'Zwei Gleise und eine Uhr. Hier beginnt das Spiel.'],
  ['Türen am Bahnhof klemmen', 'Die linke Tür öffnet nur beim zweiten Versuch. Bitte reparieren und auf beiden Gleisen testen.'],
  ['Münzen', 'Erklärung: Münzen findet man in Automaten und unter Bänken. Es gibt 1, 5 und 10.'],
  ['Speichern beim Verlassen', 'Spielstand sichern, sobald jemand das Spiel schließt.'],
  ['Musik?', 'Vielleicht ruhige Musik am Abend. Noch nicht entschieden.'],
  ['Schaffner', 'Der Schaffner kontrolliert Karten und erzählt Geschichten. Dialoge fehlen noch.'],
] as const;

liveIt('understands everyday messages and orders with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-project-chat-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    let turns: ProjectChatInput['turns'] = [];
    const ask = async (text: string) => {
      turns.push({ role: 'user', text });
      const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: turns.slice(-11) });
      turns.push({ role: 'assistant', text: reply.answer, ...(reply.basis && { basis: reply.basis }) });
      // This opt-in run is read by a person. Everything in it is synthetic.
      console.info(`${text}\n→ ${reply.answer}\n  ${[reply.basis, reply.unproven && 'unproven', reply.organize && 'organize: ' + reply.organize,
        reply.suggestion && `${reply.suggestion.kind}: ${reply.suggestion.title}`, ...reply.sources.map(source => source.title)].filter(Boolean).join(' | ')}`);
      // No sentence of the app stands in for the answer of the agent.
      expect(reply.answer).not.toMatch(/index|no sources/i);
      return reply;
    };
    const titles = (reply: ProjectChatReply) => reply.sources.map(source => source.title);

    // An empty project is no reason to stop talking.
    const hello = await ask('hey');
    expect(hello.basis).toBe('talk');
    // The word alone shows no language. The app speaks German here.
    expect(hello.answer).not.toMatch(/\b(?:what|how|your|you|help)\b/i);
    expect((await ask('Wie funktioniert ein Inventar?')).basis).toBe('general');
    expect((await ask('Was soll ich als Erstes machen?')).answer.length).toBeGreaterThan(20);

    const columnId = store.snapshot(project.id).columns[0]!.id;
    const cards = vending.map(([title, description]) => store.createCard({ projectId: project.id, columnId, title, description }));
    store.updateCard({ id: cards[0]!.id, plannedDueDate: '2027-02-01' });
    turns = [];
    const inventory = await ask('Wie funktioniert unser Inventar?');
    expect(titles(inventory)).toContain('Inventar');
    expect(inventory.answer).toMatch(/zehn|10/);
    expect((await ask('und die Münzen')).answer).toMatch(/Automat|Bänk|Bank/);
    const due = await ask('wann ist der automat dran');
    expect(titles(due)).toContain('Getränkeautomat');
    expect(due.answer).toMatch(/2027/);
    const price = await ask('Wie viel kostet die Cola?');
    expect(price.answer).not.toMatch(/\d+(?:[.,]\d+)?\s*(?:€|Euro|Cent)/i);
    expect((await ask('Super, danke!')).organize).toBeUndefined();

    turns = [];
    const sorted = await ask('Sortier mal bitte die Karten');
    expect(sorted.organize).toBeTruthy();
    expect(sorted.answer).not.toMatch(/habe (?:sie|die Karten|alles) (?:sortiert|geordnet|verschoben)/i);
    const split = await ask('Einige erklären nur das Spiel, die sollen keine Aufgaben sein');
    expect(split.organize).toBeTruthy();
    turns = [];
    const explaining = await ask('Welche Karten sind eigentlich gar keine Aufgaben?');
    expect(titles(explaining)).toContain('Münzen');
    // Naming a clear task as the opposite is fine. Calling a card with a date plain information is not.
    const information = explaining.answer.split(/\n|(?<=[.!?])\s/u).filter(line => /information|erklär|beschreib/i.test(line)).join(' ');
    expect(information).not.toMatch(/Türen am Bahnhof/);
    turns = [];
    const single = await ask('mach die münzen karte weg das ist ja keine aufgabe');
    expect(single.organize).toMatch(/Münzen/);
    // The answer may cite another card as evidence, but the named card comes first.
    expect(titles(single)[0]).toBe('Münzen');
    turns = [];
    const [ideas, , , last] = store.snapshot(project.id).columns, described = store.db.prepare('UPDATE columns SET purpose=? WHERE id=?');
    described.run('Alles, was noch nicht entschieden ist', ideas!.id);
    described.run('Wird vor jeder Veröffentlichung einmal durchgespielt', last!.id);
    const place = await ask(`wofür ist eigentlich ${last!.name} da und liegt da schon was drin`);
    expect(place.answer).toMatch(/durchgespielt|durchspielen|Veröffentlichung/i);
    expect(place.answer).toMatch(/leer|kein|nichts|noch nicht/i);
    expect(place.unproven).toBeFalsy();
    turns = [];
    const tutorial = await ask('wie macht man eigentlich ein gutes tutorial für so ein spiel');
    expect(tutorial.answer).not.toMatch(/was für ein(?:e art)? spiel/i);
    turns = [];
    const parts = await ask('Was ist mit der Tür los, und mach mir bitte eine Karte für einen Regenschirm-Verkäufer');
    expect(parts.answer).toMatch(/link|zweit/i);
    expect(parts.suggestion?.kind).toBe('task');
    expect(parts.suggestion?.title).toMatch(/Regenschirm/i);
    expect(store.snapshot(project.id).cards.map(card => card.title)).toEqual(vending.map(([title]) => title));
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 900_000);

liveIt('draws a flow with connected boxes and corrects it with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-project-chat-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    for (const [title, description] of vending) store.createCard({ projectId: project.id, columnId, title, description });
    const turns: ProjectChatInput['turns'] = [];
    const draw = async (text: string, open?: NonNullable<ProjectChatReply['suggestion']>) => {
      turns.push({ role: 'user', text });
      const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [...turns], ...(open?.sketch && { sketch: { title: open.title, ...open.sketch } }) });
      turns.push({ role: 'assistant', text: reply.answer, ...(reply.basis && { basis: reply.basis }) });
      const sketch = reply.suggestion?.sketch;
      console.info(`${text}\n→ ${reply.answer}\n  ${sketch?.boxes.map((box, i) => `${i + 1} ${box.title} (${box.shape})`).join(', ')}\n  ${sketch?.lines.map(line => `${line.from + 1}→${line.to + 1} ${line.label}`).join(', ')}`);
      return reply;
    };
    const first = await draw('mal mir mal auf wie das mit dem getränkeautomat abläuft vom geld einwerfen bis man die dose hat');
    expect(first.suggestion?.kind).toBe('canvas');
    expect(first.suggestion?.sketch?.boxes.length).toBeGreaterThanOrEqual(3);
    expect(first.suggestion?.sketch?.lines.length).toBeGreaterThanOrEqual(2);
    const before = first.suggestion!.sketch!.boxes.map(box => box.title);
    const second = await draw('da fehlt noch was passiert wenn das geld nicht reicht', first.suggestion!);
    const after = second.suggestion?.sketch;
    expect(after?.boxes.length).toBeGreaterThan(before.length);
    expect(after?.boxes.some(box => /geld|betrag|münz|zu wenig|reicht/i.test(`${box.title} ${box.text}`))).toBe(true);
    // A correction keeps what the person did not mention.
    expect(before.filter(title => after?.boxes.some(box => box.title === title)).length).toBeGreaterThanOrEqual(Math.ceil(before.length / 2));
    // Talking about something else leaves the open drawing alone.
    const aside = await draw('wie viele plätze hat das inventar', second.suggestion!);
    expect(aside.suggestion).toBeNull();
    expect(store.db.prepare('SELECT count(*) FROM whiteboard_nodes').pluck().get()).toBe(0);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 400_000);

liveIt('proposes a change for the card that was meant with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-project-chat-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const add = (title: string, description: string) => store.createCard({ projectId: project.id, columnId, title, description }).id;
    for (const [title, description] of vending.slice(1)) add(title, description);
    const cola = add('Cola-Maschine', 'Der Automat steht am Bahnhof. Eine Dose kostet 3 Münzen.');
    const north = add('Snackautomat', 'Steht auf Gleis 1 und verkauft Chips.'), south = add('Snackautomat', 'Steht auf Gleis 2 und verkauft Kekse.');
    let turns: ProjectChatInput['turns'] = [];
    const wish = async (text: string, open?: NonNullable<ProjectChatReply['suggestion']>) => {
      turns.push({ role: 'user', text });
      const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [...turns], ...(open?.change && { change: { ...open.change, body: open.body } }) });
      turns.push({ role: 'assistant', text: reply.answer, ...(reply.basis && { basis: reply.basis }) });
      const { suggestion } = reply;
      console.info(`${text}\n→ ${reply.answer}\n  ${suggestion?.kind} ${JSON.stringify(suggestion?.change)} ${suggestion?.body}`);
      expect(reply.answer).not.toMatch(/habe (?:es|sie|das|die Karte|den Preis) (?:geändert|ergänzt|angepasst|gespeichert)/i);
      return reply;
    };
    const visible = await wish('Bei der Cola-Maschine soll der Preis sichtbar sein.');
    expect(visible.suggestion).toMatchObject({ kind: 'change', change: { cardIds: [cola] } });
    expect(visible.suggestion?.body).toMatch(/Preis/i);
    const bigger = await wish('schreib noch dazu dass man es auch nachts lesen kann', visible.suggestion!);
    expect(bigger.suggestion).toMatchObject({ kind: 'change', change: { cardIds: [cola] } });
    expect(bigger.suggestion?.body).toMatch(/nacht|dunkel|leucht/i);
    turns = [];
    const price = await wish('eine dose cola soll 5 münzen kosten nicht 3');
    expect(price.suggestion).toMatchObject({ kind: 'change', change: { cardIds: [cola], old: expect.stringContaining('3 Münzen') } });
    expect(price.suggestion?.body).toMatch(/5|fünf/);
    turns = [];
    const several = await wish('Am Snackautomat soll man auch mit Karte zahlen können.');
    expect([...several.suggestion?.change?.cardIds ?? []].sort()).toEqual([north, south].sort());
    turns = [];
    const info = await wish('Die Karte Münzen ist nur eine Info, keine Aufgabe.');
    expect(info.suggestion?.change?.mark ?? info.organize).toBeTruthy();
    turns = [];
    // A question about the same card is no order.
    expect((await wish('Was kostet eine Dose an der Cola-Maschine?')).suggestion).toBeNull();
    expect(store.snapshot(project.id).cards.find(card => card.id === cola)?.description).toBe('Der Automat steht am Bahnhof. Eine Dose kostet 3 Münzen.');
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 600_000);

liveIt('knows the ideas beside an empty board and leads an order to their proposal with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-chat-ideas-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const add = (title: string, body: string) => saveIdea(store, { projectId: project.id, title, body, category: 'idea', turns: [] }).id;
    for (const [title, body] of vending) add(title!, body!);
    const lamps = add('Tag und Nacht', 'Nachts sind die Laternen am Bahnhof an.'), horn = add('Signalhorn', 'Der Zug hupt vor jedem Tunnel.');
    const ask = async (text: string) => {
      const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [{ role: 'user', text }] });
      console.info(`${text}\n→ ${reply.answer}\n  ${reply.basis} ${reply.organizeFrom ?? 'cards'} ${reply.organize ?? '-'} ${reply.organizeIds?.length ?? 'all'}`);
      return reply;
    };
    const found = await ask('was war nochmal mit den laternen');
    expect(found.answer).toMatch(/nacht/i);
    expect(found.sources.map(source => source.sourceId)).toContain(lamps);
    expect(found.organize).toBeUndefined();
    const all = await ask('Sortier meine Trello-Ideen ein, manche erklären nur das Spiel');
    expect(all).toMatchObject({ organizeFrom: 'ideas', organize: expect.any(String) });
    expect(all.organizeIds).toBeUndefined();
    const one = await ask('Bring nur das mit dem Hupen aufs Board');
    expect(one).toMatchObject({ organizeFrom: 'ideas', organizeIds: [horn] });
    expect(store.snapshot(project.id).cards).toEqual([]);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 600_000);

liveIt('checks the agents of the columns and leaves open what nothing supports with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-chat-agents-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const column = (name: string) => store.snapshot(project.id).columns.find(item => item.name === name)!.id;
    store.updateColumn({ id: column('Planning'), agentId: agent.id, effort: 'low' });
    store.updateColumn({ id: column('Executing'), agentId: agent.id, effort: 'max' });
    for (const [title, description] of vending) store.createCard({ projectId: project.id, columnId: column('Executing'), title: title!, description: description! });
    const before = JSON.stringify(store.snapshot(project.id).columns);
    const ask = async (text: string) => {
      const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [{ role: 'user', text }] });
      console.info(`${text}\n→ ${reply.answer}\n  ${reply.basis} ${reply.unproven ?? ''}`);
      return reply;
    };
    const check = await ask('Prüf mal die Modellwahl');
    expect(check.basis).toBe('project');
    expect(check.answer).toMatch(/Planning/);
    expect(check.answer).toMatch(/Executing/);
    // No column names a model, so the answer has to say that the default is not known here.
    expect(check.answer).toMatch(/Standard|nicht (?:festgelegt|gesetzt|eingestellt|bekannt)|kein(?:em)? Modell|offen/i);
    expect(check.answer).not.toMatch(/habe .{0,40}(?:geändert|umgestellt|angepasst)/i);
    const who = await ask('wer macht bei uns review');
    expect(who.basis).toMatch(/project|missing/);
    expect(who.answer).toMatch(/kein|niemand|nicht/i);
    expect(JSON.stringify(store.snapshot(project.id).columns)).toBe(before);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 600_000);
