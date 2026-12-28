import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { discussWhiteboardLevel } from '../../src/main/whiteboard-level-talk';
import type { PlannerExecutor } from '../../src/main/workflow-planner';
import { recipientChanged } from '../../src/shared/project-chat';
import type { WhiteboardTalkInput } from '../../src/shared/whiteboard-talk';

type Row = { id: string; title: string; text?: string; at?: number[]; in?: string; whiteboard?: true; draft?: true; card?: string };
type Seen = { canvas: { boxes: Row[]; areas: Row[]; links: string[][] }; inner: Array<{ inside: string; title: string; boxes: Row[]; links: string[][]; areas?: Row[]; more?: number }> };
const edit = (action: string, extra: object) => ({ action, box: null, title: null, text: null, shape: null, in: null, x: null, y: null, from: null, to: null, label: null, ...extra });

/** The agent is simulated. It reads the real prompt and answers in the file Codex would write. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-level-talk-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const add = (title: string, extra: object = {}) => createWhiteboardNode(store, { projectId, title, x: 0, y: 0, planState: 'draft', ...extra });
  const prompts: string[] = [];
  const line = (name: string) => JSON.parse(prompts.at(-1)!.split('\n').find(item => item.startsWith(name + ': '))!.slice(name.length + 2)) as unknown;
  const seen = () => ({ canvas: line('canvas'), inner: line('inner') }) as Seen;
  /** Answers with the short names the agent was given. */
  const answer = (reply: object | ((seen: Seen) => object), during?: () => void) => vi.fn<PlannerExecutor>(async call => {
    prompts.push(call.stdin!);
    during?.();
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Es fehlt die Bezahlung.', cited: [], sources: [], changes: [], ...(typeof reply === 'function' ? reply(seen()) : reply) }));
  });
  const ask = (execute: PlannerExecutor, extra: Partial<WhiteboardTalkInput> = {}) =>
    discussWhiteboardLevel(store, { projectId, boardId: null, question: 'Was fehlt hier?', recipientKey: projectChatSettings(store).recipient!.key, ...extra }, execute);
  return { store, projectId, add, prompts, line, seen, answer, ask };
}
const named = (rows: Row[], title: string) => rows.find(row => row.title === title)!.id;

describe('talking about a whole whiteboard', () => {
  it('supplies the open whiteboard and what its inner whiteboards hold, without a project ID', async () => {
    const { store, projectId, add, seen, prompts, answer, ask } = fixture();
    const shop = add('Laden', { x: 600, subBoard: true }), till = add('Kasse', { boardId: shop.id, subBoard: true });
    const start = add('Startseite', { description: 'Zeigt drei Angebote' }), pay = add('Bezahlen', { boardId: till.id, planState: 'accepted' }), bill = add('Rechnung', { boardId: till.id, y: 300 });
    const column = createWhiteboardSection(store, { projectId, title: 'Jetzt', x: 0, y: 500, layout: 'column' });
    add('Suche', { sectionId: column.id });
    createWhiteboardEdge(store, { projectId, sourceId: start.id, targetId: shop.id, label: 'führt zu', planState: 'draft' });
    createWhiteboardEdge(store, { projectId, sourceId: pay.id, targetId: bill.id, planState: 'draft' });
    const execute = answer(({ inner, canvas }) => ({ cited: [named(inner[1]!.boxes, 'Bezahlen'), named(canvas.boxes, 'Startseite'), 'B99', 'B99'] }));
    const reply = await ask(execute);
    const { canvas, inner } = seen();
    expect(canvas.boxes.map(row => row.title)).toEqual(['Laden', 'Startseite', 'Suche']);
    expect(canvas.boxes[0]).toMatchObject({ whiteboard: true, at: [600, 0, 222, 110] });
    expect(canvas.boxes[1]).toMatchObject({ text: 'Zeigt drei Angebote', draft: true });
    // The column decides where its boxes lie, so there is no place to change.
    expect(canvas.boxes[2]).toMatchObject({ in: canvas.areas[0]!.id });
    expect(canvas.boxes[2]).not.toHaveProperty('at');
    expect(canvas.areas).toMatchObject([{ kind: 'column', title: 'Jetzt' }]);
    expect(canvas.links).toEqual([[named(canvas.boxes, 'Startseite'), named(canvas.boxes, 'Laden'), 'führt zu']]);
    expect(inner.map(({ inside, title }) => [inside, title])).toEqual([[named(canvas.boxes, 'Laden'), 'Laden'], [named(inner[0]!.boxes, 'Kasse'), 'Kasse']]);
    expect(inner[1]!.boxes.map(row => row.title)).toEqual(['Bezahlen', 'Rechnung']);
    expect(inner[1]!.boxes[0]).not.toHaveProperty('draft');
    expect(inner[1]!.links).toEqual([inner[1]!.boxes.map(row => row.id)]);
    for (const { id } of whiteboardSnapshot(store, projectId).nodes) expect(prompts[0]).not.toContain(id);
    expect(prompts[0]).not.toContain(projectId);
    expect(reply).toEqual({ answer: 'Es fehlt die Bezahlung.', cited: [{ id: pay.id, title: 'Bezahlen' }, { id: start.id, title: 'Startseite' }], sources: [], proposal: [], withheld: 0, left: 0 });
    const { args, cwd, patient } = execute.mock.calls[0]![0];
    expect(existsSync(cwd)).toBe(false);
    expect(args).toEqual(expect.arrayContaining(['--model', 'test-model', '--sandbox', 'read-only', '--ephemeral']));
    expect(patient).toBe(true);
  });

  it('looks only at the opened inner whiteboard and below it', async () => {
    const { add, seen, line, prompts, answer, ask } = fixture();
    const shop = add('Laden', { subBoard: true });
    add('Startseite'); add('Regal', { boardId: shop.id });
    await ask(answer({}), { boardId: shop.id });
    expect(seen().canvas.boxes.map(row => row.title)).toEqual(['Regal']);
    expect(line('Open whiteboard')).toBe('Laden');
    expect(prompts[0]).not.toContain('Startseite');
    await expect(ask(answer({}), { boardId: crypto.randomUUID() })).rejects.toThrow('gibt es in diesem Projekt nicht');
    expect(prompts).toHaveLength(1);
  });

  it('plans with the open cards of the board and proposes a new whiteboard, which one click saves', async () => {
    const { store, projectId, add, line, prompts, answer, ask } = fixture();
    const start = add('Startseite');
    const columnId = store.snapshot(projectId).columns[0]!.id;
    store.createCard({ projectId, columnId, title: 'Rechnung als PDF', description: 'Interner Text' });
    const reply = await ask(answer(({ canvas }) => ({ changes: [edit('add', { box: 'N1', title: 'Kasse', shape: 'whiteboard', x: 400, y: 0 }),
      edit('add', { box: 'N2', title: 'Zahlung prüfen', in: 'N1', x: 40, y: 40 }), edit('connect', { from: canvas.boxes[0]!.id, to: 'N1', label: 'dann' })] })), { plan: true, question: '' });
    expect(line('Kanban cards')).toEqual([['Rechnung als PDF', store.snapshot(projectId).columns[0]!.name]]);
    expect(prompts[0]).not.toContain('Interner Text');
    expect(prompts[0]).toContain('Wish of the person: null');
    // Asking saves nothing.
    expect(whiteboardSnapshot(store, projectId).nodes).toHaveLength(1);
    applyWhiteboardChanges(store, { projectId, changes: reply.proposal });
    const { nodes, edges } = whiteboardSnapshot(store, projectId);
    const till = nodes.find(node => node.title === 'Kasse')!;
    expect(till).toMatchObject({ subBoard: true, x: 400 });
    expect(nodes.find(node => node.title === 'Zahlung prüfen')).toMatchObject({ boardId: till.id, planState: 'draft' });
    expect(edges).toMatchObject([{ sourceId: start.id, targetId: till.id, label: 'dann' }]);
    // A question does not send the cards along.
    await ask(answer({}));
    expect(prompts[1]).not.toContain('Kanban cards: ');
  });

  it('starts from a wish on an empty whiteboard', async () => {
    const { prompts, answer, ask } = fixture();
    const reply = await ask(answer({ changes: [edit('add', { box: 'N1', title: 'Startseite', x: 40, y: 40 })] }), { plan: true, question: 'Ein Laden für Tee' });
    expect(prompts[0]).toContain('Wish of the person: "Ein Laden für Tee"');
    expect(reply).toMatchObject({ answer: 'Es fehlt die Bezahlung.', proposal: [{ kind: 'create-node', title: 'Startseite', x: 40, y: 40 }] });
  });

  it('keeps an answer whose boxes changed meanwhile, and offers no edit that is impossible', async () => {
    const { store, projectId, add, answer, ask } = fixture();
    const start = add('Startseite');
    const changed = await ask(answer(({ canvas }) => ({ cited: [canvas.boxes[0]!.id], changes: [edit('edit', { box: canvas.boxes[0]!.id, title: 'Start' })] }), () =>
      updateWhiteboardNode(store, { projectId, id: start.id, title: 'Anfang' })));
    // The edit names the title it was made for, so the canvas can say that it is out of date.
    expect(changed).toMatchObject({ cited: [{ id: start.id, title: 'Startseite' }], proposal: [{ kind: 'update-node', base: { title: 'Startseite' }, title: 'Start' }] });
    expect(await ask(answer({ changes: [edit('move', { box: 'B7', x: 0, y: 0 })] }))).toMatchObject({ answer: 'Es fehlt die Bezahlung.', proposal: [], proposalRefused: true });
  });

  it('corrects the open proposal and sends the conversation along', async () => {
    const { add, line, answer, ask } = fixture();
    const shop = add('Laden', { subBoard: true });
    const first = await ask(answer({ changes: [edit('add', { box: 'N1', title: 'Regal', in: 'B1', x: 40, y: 40 })] }));
    expect(first.proposal).toMatchObject([{ boardId: shop.id }]);
    const history = [{ role: 'user' as const, text: 'Was fehlt?' }, { role: 'assistant' as const, text: 'Ein Regal.' }];
    const next = await ask(answer({ changes: [edit('add', { box: 'N1', title: 'Teeregal', in: 'B1', x: 40, y: 40 })] }), { question: 'Nenn es Teeregal', history, proposal: first.proposal });
    expect(line('Current proposal')).toMatchObject([{ action: 'add', box: 'N1', title: 'Regal', in: 'B1' }]);
    expect(line('Previous conversation (most recent last)')).toEqual(history);
    expect(next.proposal).toMatchObject([{ id: first.proposal[0]!.id, title: 'Teeregal' }]);
  });

  it('keeps back a box that looks like a key and says how many', async () => {
    const { add, prompts, seen, answer, ask } = fixture();
    add('Zugang', { description: 'sk-' + 'a'.repeat(24) }); add('Startseite');
    expect(await ask(answer({}))).toMatchObject({ withheld: 1 });
    expect(seen().canvas.boxes.map(row => row.title)).toEqual(['Startseite']);
    expect(prompts[0]).not.toContain('sk-aaa');
    await expect(ask(answer({}), { question: 'Nutze sk-' + 'a'.repeat(24) })).rejects.toThrow('Modellübergabe gesperrt');
    expect(prompts).toHaveLength(1);
  });

  it('sends no key along with the cards, the sources or the name of the open whiteboard', async () => {
    const { store, projectId, add, line, prompts, answer, ask } = fixture();
    const key = 'sk-' + 'a'.repeat(24), columnId = store.snapshot(projectId).columns[0]!.id;
    const shop = add('Laden ' + key, { subBoard: true });
    add('Regal', { boardId: shop.id });
    store.createCard({ projectId, columnId, title: 'Teeregal bauen' });
    const privateColumn = store.snapshot(projectId).columns[1]!.id;
    store.db.prepare('UPDATE columns SET name = ? WHERE id = ?').run('Note ' + key, privateColumn);
    store.createCard({ projectId, columnId: privateColumn, title: 'Private column' });
    const done = store.createCard({ projectId, columnId, title: 'Finished task' });
    store.db.prepare('UPDATE cards SET completed_at = ? WHERE id = ?').run(new Date().toISOString(), done.id);
    store.createCard({ projectId, columnId, title: 'Teeregal mit ' + key });
    store.setCardArchived({ id: store.createCard({ projectId, columnId, title: 'Teeregal von früher' }).id, archived: true });
    await ask(answer({}), { plan: true, question: 'Was fehlt beim Teeregal?', boardId: shop.id });
    expect(line('Open whiteboard')).toBe('main board');
    expect(line('Kanban cards')).toEqual([['Teeregal bauen', store.snapshot(projectId).columns[0]!.name]]);
    expect(JSON.stringify(line('Project sources (may be stale)'))).toContain('Teeregal bauen');
    expect(prompts[0]).not.toContain(key);
  });

  it('proposes no new whiteboard for the canvas of a team, which only the shared whiteboard can write', async () => {
    const { store, projectId, add, prompts, answer, ask } = fixture();
    createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
    add('Startseite');
    expect(await ask(answer({ changes: [edit('add', { box: 'N1', title: 'Kasse', shape: 'whiteboard', x: 0, y: 300 })] }))).toMatchObject({ proposal: [], proposalRefused: true });
    expect(prompts[0]).not.toContain('"whiteboard" makes a new');
  });

  it('shortens a large whiteboard and says what found no room', async () => {
    const { store, projectId, add, seen, answer, ask } = fixture();
    const text = 'Ein langer Plantext. '.repeat(20);
    store.db.transaction(() => {
      const shop = add('Laden', { subBoard: true });
      for (let i = 0; i < 120; i++) add('Box ' + i, { x: i * 300, description: text });
      for (let i = 0; i < 320; i++) add('Regal ' + i, { x: i * 300, description: text, boardId: shop.id });
    })();
    const reply = await ask(answer(({ canvas }) => ({ changes: [edit('edit', { box: named(canvas.boxes, 'Box 3'), title: 'Kasse', text: 'Kurz' })] })));
    const { canvas, inner } = seen();
    expect(canvas.boxes).toHaveLength(121);
    expect(JSON.stringify(canvas.boxes.map(row => row.title + (row.text ?? ''))).length).toBeLessThan(21_000);
    expect(inner[0]!.boxes).toHaveLength(300);
    expect(inner[0]!.more).toBe(20);
    expect(reply.left).toBe(20);
    // The agent saw only a part of that text, so it stays.
    expect(reply.proposal).toMatchObject([{ title: 'Kasse', base: { title: 'Box 3' } }]);
    expect(reply.proposal[0]).not.toHaveProperty('description');
    expect(whiteboardSnapshot(store, projectId).nodes).toHaveLength(441);
  });

  it('asks only the agent that was shown and refuses unusable input and answers', async () => {
    const { add, prompts, answer, ask } = fixture();
    add('Startseite');
    await expect(ask(answer({}), { recipientKey: 'other' })).rejects.toThrow(recipientChanged);
    for (const extra of [{ question: ' ' }, { question: 'a'.repeat(2001) }]) await expect(ask(answer({}), extra)).rejects.toThrow('1 bis 2000 Zeichen');
    await expect(ask(answer({}), { history: Array.from({ length: 7 }, () => ({ role: 'user' as const, text: 'Hallo' })) })).rejects.toThrow('Gesprächsverlauf');
    expect(prompts).toEqual([]);
    for (const reply of [{ answer: ' ' }, { answer: 'a'.repeat(5001) }, { cited: null }]) await expect(ask(answer(reply))).rejects.toThrow('keine begrenzte Antwort');
  });

  it('describes the answer for a strict schema', async () => {
    const { add, answer, ask } = fixture();
    add('Startseite');
    let schema: { required: string[]; properties: { changes: { items: { required: string[]; properties: Record<string, { enum?: unknown[] }> } } } } | undefined;
    await ask(vi.fn<PlannerExecutor>(async call => { schema = JSON.parse(readFileSync(join(call.cwd, 'schema.json'), 'utf8')) as typeof schema; await answer({})(call); }));
    const { required, properties } = schema!.properties.changes.items;
    // Structured output needs every key.
    expect([...required].sort()).toEqual(Object.keys(properties).sort());
    expect(properties.shape!.enum).toContain('whiteboard');
  });
});
