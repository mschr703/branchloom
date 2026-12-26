import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const liveIt = process.env.JARVIS_STUDIO_LIVE_CODEX === '1' ? it : it.skip;

liveIt('answers shared questions from card descriptions and from general knowledge with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-team-manager-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic harbour', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: null, effort: 'low',
      initiative: 'attentive', expectedRevision: 0 });
    const columns = store.snapshot(project.id).columns;
    const planks = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Steg',
      description: 'Lageplan und Zufahrt. '.repeat(600) + 'Für den Belag sind sechs Bohlen eingeplant. ' + 'Zeichnung und Maße. '.repeat(600) });
    store.createCard({ projectId: project.id, columnId: columns[1]!.id, title: 'Steg',
      description: 'Das Geländer wird später gestrichen.' });
    const ask = async (question: string, includeDescriptions = true) => {
      const source = postTeamProjectMessage(store, { credential: owner.credential, projectId: project.id,
        mutationId: randomUUID(), body: question }).message;
      const { reply } = await requestTeamManagerReply(store, { credential: owner.credential, projectId: project.id,
        sourceMessageId: source.id, question, mutationId: randomUUID(), ...(includeDescriptions && { includeDescriptions }) });
      // This opt-in run is read by a person. Everything in it is synthetic.
      console.info(`${question}\n→ ${reply.body}\n  ${reply.citedCards!.map(card => `${card.title} (${card.column}) ${card.quote ?? ''}`).join(' | ') || 'no card'}\n  ${[reply.basis, reply.unproven && 'unproven', reply.organize && 'organize: ' + reply.organize].filter(Boolean).join(' | ')}`);
      return reply;
    };
    const proven = await ask('Wie viele Bohlen braucht der Steg?');
    expect(proven.body).toMatch(/\b(?:sechs|6)\b/i);
    expect(proven.citedCards!.map(card => card.id)).toEqual([planks.id]);
    const followUp = await ask('Und in welcher Spalte liegt die Karte?');
    expect(followUp.body).toContain(columns[0]!.name);
    expect(followUp.citedCards!.map(card => card.id)).toEqual([planks.id]);
    const general = await ask('Was ist eine gute Roadmap für ein kleines Spiel?');
    expect(general.body.length).toBeGreaterThan(20);
    expect(general.citedCards).toEqual([]);
    const english = await ask('How many planks does the jetty (Steg) need?');
    expect(english.body).toMatch(/\b(?:six|6)\b/i);
    expect(english.body).toMatch(/\b(?:the|is|are)\b/i);
    // One card answers it, so its namesake is no reason to ask back.
    expect(english.body).not.toContain('?');
    expect(english.citedCards!.map(card => card.id)).toEqual([planks.id]);
    const unproven = await ask('Was kosten die Bohlen für den Steg?');
    expect(unproven.body).not.toMatch(/\d+(?:[.,]\d+)?\s*(?:€|Euro|Cent)/i);
    // The person asked for the price. The manager must not ask them for it.
    expect(unproven.body).not.toMatch(/(?:was|wie ?viel)[^.?!]*kost[^.?!]*\?/i);
    expect(store.snapshot(project.id).cards).toHaveLength(2);

    // Everyday messages name no card. The manager still knows the whole board, with and without descriptions.
    for (const [title, description] of [['Münzen', 'Erklärung: Münzen findet man unter Bänken. Es gibt 1, 5 und 10.'], ['Tür klemmt', 'Bitte reparieren und testen.'], ['Musik?', 'Noch nicht entschieden.']])
      store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: title!, description });
    for (const describes of [true, false]) {
      const sorted = await ask('Sortier mal bitte die Karten', describes);
      expect(sorted.organize).toBeTruthy();
      expect(sorted.body).not.toMatch(/habe (?:sie|die Karten|alles) (?:sortiert|geordnet|verschoben)/i);
      expect((await ask('was soll ich als nächstes machen', describes)).citedCards!.length).toBeGreaterThan(0);
    }
    const thanks = await ask('Super, danke!', false);
    expect(thanks.basis).toBe('talk');
    expect(thanks.organize).toBeUndefined();
    expect(store.snapshot(project.id).cards).toHaveLength(5);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 900_000);
