import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, createWhiteboardSection, deleteWhiteboardSection } from '../../src/main/whiteboard';
import { suggestCardPlaces } from '../../src/main/whiteboard-card-suggestion';
import { hideWhiteboardCards } from '../../src/main/whiteboard-hidden-cards';
import type { PlannerExecutor } from '../../src/main/workflow-planner';
import { recipientChanged } from '../../src/shared/project-chat';
import { MAX_SUGGESTED_AREAS, MAX_SUGGESTED_CARDS } from '../../src/shared/whiteboard-card-places';

type Group = { place: string; title?: string | null; reason?: string; cards: string[] };

/** The agent is simulated. It reads the real prompt and answers in the file Codex would write. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-suggestion-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = (title: string, extra: object = {}) => store.createCard({ projectId, columnId, title, description: 'Geheime Beschreibung', ...extra }).id;
  const prompts: string[] = [];
  const answer = (groups: Group[] | string, during?: () => void) => vi.fn<PlannerExecutor>(async call => {
    prompts.push(call.stdin!);
    during?.();
    writeFileSync(call.outputPath, typeof groups === 'string' ? groups : JSON.stringify({ groups: groups.map(group => ({ title: null, reason: 'Gehört zusammen.', ...group })) }));
  });
  const ask = (cardIds: string[], execute: PlannerExecutor, extra: object = {}) =>
    suggestCardPlaces(store, { projectId, cardIds, wish: '', recipientKey: projectChatSettings(store).recipient!.key, ...extra }, execute);
  return { store, projectId, card, prompts, answer, ask };
}

describe('a suggestion for where waiting cards belong', () => {
  it('sends titles, columns and labels, never descriptions, and names the chosen model', async () => {
    const { store, projectId, card, prompts, answer, ask } = fixture();
    const pay = card('Rechnung als PDF', { labels: ['Kasse'] }), login = card('Anmeldung');
    const area = createWhiteboardSection(store, { projectId, title: 'Bezahlen', x: 0, y: 0, layout: 'column' });
    createWhiteboardNode(store, { projectId, title: 'Warenkorb', description: 'Auch geheim', x: 0, y: 0, sectionId: area.id });
    const execute = answer([{ place: 'P1', cards: ['C1'], reason: ' Rund ums Bezahlen. ' }, { place: 'N1', title: ' Konto ', cards: ['C2'] }]);
    const reply = await ask([pay, login], execute, { wish: 'Nach Themen der App' });
    expect(reply).toEqual({ asked: 2, withheld: 0, groups: [
      { place: { kind: 'section', id: area.id }, reason: 'Rund ums Bezahlen.', cardIds: [pay] },
      { place: { kind: 'new', title: 'Konto' }, reason: 'Gehört zusammen.', cardIds: [login] }] });
    expect(prompts[0]).toContain('Rechnung als PDF');
    expect(prompts[0]).toContain(`"column":${JSON.stringify(store.snapshot(projectId).columns[0]!.name)}`);
    expect(prompts[0]).toContain('Kasse');
    expect(prompts[0]).toContain('Warenkorb');
    expect(prompts[0]).toContain('Nach Themen der App');
    expect(prompts[0]).not.toMatch(/geheim/i);
    const { args, cwd } = execute.mock.calls[0]![0];
    expect(existsSync(cwd)).toBe(false);
    expect(args).toEqual(expect.arrayContaining(['--model', 'test-model', '--sandbox', 'read-only', '--ephemeral']));
    expect(args.join(' ')).toContain('model_reasoning_effort="low"');
    // Nothing is saved by asking.
    expect(store.db.prepare('SELECT COUNT(*) FROM whiteboard_nodes').pluck().get()).toBe(1);
  });

  it('knows sub-boards and what lies inside them', async () => {
    const { store, projectId, card, prompts, answer, ask } = fixture();
    const id = card('Versand');
    const shop = createWhiteboardNode(store, { projectId, title: 'Shop', x: 0, y: 0, subBoard: true });
    const inner = createWhiteboardSection(store, { projectId, title: 'Lager', x: 0, y: 0, boardId: shop.id });
    const reply = await ask([id], answer([{ place: 'P2', cards: ['C1'] }]));
    expect(prompts[0]).toContain('Shop / Lager');
    expect(reply.groups).toMatchObject([{ place: { kind: 'section', id: inner.id } }]);
    expect((await ask([id], answer([{ place: 'P1', cards: ['C1'] }]))).groups).toMatchObject([{ place: { kind: 'board', id: shop.id } }]);
  });

  it('takes only what fits from the answer', async () => {
    const { store, projectId, card, answer, ask } = fixture();
    const [a, b, c] = [card('A'), card('B'), card('C')];
    const area = createWhiteboardSection(store, { projectId, title: 'Bezahlen', x: 0, y: 0 });
    const { groups } = await ask([a, b, c], answer([
      { place: 'P9', cards: ['C1'] }, { place: 'N1', title: 'bezahlen', cards: ['C1', 'C9'] }, { place: 'N2', title: 'Konto', cards: ['C1', 'C2'] },
      { place: 'N3', title: 'KONTO', cards: ['C3'] }, { place: 'N4', title: '  ', cards: ['C3'] }, { place: 'N5', title: 'Leer', cards: [] }]));
    // A new area with the name of one that exists means that one, and two with the same name are one.
    expect(groups.map(({ place, cardIds }) => [place, cardIds])).toEqual([
      [{ kind: 'section', id: area.id }, [a]], [{ kind: 'new', title: 'Konto' }, [b, c]]]);
  });

  it('leaves out what changed while the agent was thinking', async () => {
    const { store, projectId, card, answer, ask } = fixture();
    const [kept, placed, hidden, archived, homeless] = ['Bleibt', 'Liegt', 'Ausgeblendet', 'Archiv', 'Ohne Bereich'].map(title => card(title)) as [string, string, string, string, string];
    const area = createWhiteboardSection(store, { projectId, title: 'Weg', x: 0, y: 0 });
    const { groups } = await ask([kept, placed, hidden, archived, homeless], answer([{ place: 'N1', title: 'Konto', cards: ['C1', 'C2', 'C3', 'C4'] }, { place: 'P1', cards: ['C5'] }], () => {
      createWhiteboardNode(store, { projectId, title: 'x', x: 0, y: 0, reference: { kind: 'card', cardId: placed }, planState: 'draft' });
      hideWhiteboardCards(store, { projectId, cardIds: [hidden], hidden: true });
      store.setCardArchived({ id: archived, archived: true });
      deleteWhiteboardSection(store, { projectId, id: area.id });
    }));
    expect(groups.map(group => group.cardIds)).toEqual([[kept]]);
  });

  it('asks only about cards that wait, and not about more than one answer can hold', async () => {
    const { store, projectId, card, prompts, answer, ask } = fixture();
    const hidden = card('Nur Info'), many = Array.from({ length: MAX_SUGGESTED_CARDS + 5 }, (_, i) => card('Aufgabe ' + i));
    hideWhiteboardCards(store, { projectId, cardIds: [hidden], hidden: true });
    const reply = await ask([hidden, ...many], answer([]));
    expect(reply).toEqual({ asked: MAX_SUGGESTED_CARDS, withheld: 0, groups: [] });
    expect(prompts[0]).not.toContain('Nur Info');
    const execute = answer([]);
    await expect(ask([hidden], execute)).rejects.toThrow('Keine der Karten wartet noch');
    expect(execute).not.toHaveBeenCalled();
    const areas = await ask(many, answer(many.slice(0, 40).map((_, i) => ({ place: 'N' + (i + 1), title: 'Thema ' + i, cards: ['C' + (i + 1)] }))));
    expect(areas.groups).toHaveLength(MAX_SUGGESTED_AREAS);
  });

  it('asks only for as many cards as the whiteboard still takes', async () => {
    const { store, projectId, card, answer, ask } = fixture();
    const waiting = [card('A'), card('B')];
    const fill = (count: number) => store.db.transaction(() => { for (let i = 0; i < count; i++) createWhiteboardNode(store, { projectId, title: 'Notiz', x: 0, y: 0 }); })();
    fill(499);
    expect((await ask(waiting, answer([]))).asked).toBe(1);
    fill(1);
    await expect(ask(waiting, answer([]))).rejects.toThrow('Maximal 500 Whiteboard-Boxen');
  });

  it('keeps titles that look like a key on this device', async () => {
    const { store, projectId, card, prompts, answer, ask } = fixture();
    const key = 'sk-' + 'a1B2'.repeat(8), secret = card('Schlüssel ' + key), open = card('Anmeldung');
    createWhiteboardSection(store, { projectId, title: 'Zugang ' + key, x: 0, y: 0 });
    const reply = await ask([secret, open], answer([{ place: 'N1', title: 'Konto', cards: ['C1'] }]));
    expect(reply).toMatchObject({ asked: 1, withheld: 1, groups: [{ cardIds: [open] }] });
    expect(prompts[0]).not.toContain(key);
    await expect(ask([open], answer([]), { wish: key })).rejects.toThrow('gesperrt');
    await expect(ask([secret], answer([]))).rejects.toThrow('gesperrt');
    store.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(key, projectId);
    await expect(ask([open], answer([]))).rejects.toThrow('gesperrt');
  });

  it('refuses an unreadable answer, another recipient and a team project', async () => {
    const { store, projectId, card, answer, ask } = fixture();
    const id = card('Anmeldung');
    for (const text of ['', 'kein JSON', '{"groups":{}}', '{"groups":[null]}', '{"groups":[{"place":1,"title":null,"reason":"","cards":[]}]}', JSON.stringify({ groups: [], pad: 'x'.repeat(60_000) })])
      await expect(ask([id], answer(text)), text.slice(0, 40)).rejects.toThrow('Der Vorschlag war nicht lesbar');
    const execute = answer([]);
    await expect(ask([id], execute, { recipientKey: 'other' })).rejects.toThrow(recipientChanged);
    for (const extra of [{ wish: 'x'.repeat(501) }, { wish: 7 }, { cardIds: 'x' }]) await expect(ask([id], execute, extra)).rejects.toThrow('Ungültige Kartenauswahl');
    store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
    store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(projectId);
    await expect(ask([id], execute)).rejects.toThrow('nur in lokalen Projekten');
    expect(execute).not.toHaveBeenCalled();
  });
});
