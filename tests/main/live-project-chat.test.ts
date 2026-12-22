import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';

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
    expect(answer.answer).toContain('Mobile');
    expect(answer.sources.some((source) => source.cardId === card.id)).toBe(true);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 120_000);

liveIt('talks naturally without sources and still proves every project fact with a real CLI', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-project-chat-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    const project = store.createProject({ name: 'Synthetic vending game', path: root });
    const executable = resolveExecutable('codex');
    if (!executable) throw new Error('Codex CLI unavailable');
    const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const turns: { role: 'user' | 'assistant'; text: string }[] = [];
    const ask = async (text: string) => {
      turns.push({ role: 'user', text });
      const reply = await discussProject(store, { projectId: project.id, turns: turns.slice(-11) });
      turns.push({ role: 'assistant', text: reply.answer });
      // This opt-in run is read by a person. Everything in it is synthetic.
      console.info(`${text}\n→ ${reply.answer}\n  ${reply.sources.map(source => source.title).join(' | ') || 'no source'}`);
      return reply;
    };
    expect((await ask('Was macht ein gutes Inventar in einem Spiel aus?')).answer).toMatch(/^Allgemein · /);
    expect((await ask('Wer arbeitet am Automaten?')).answer).toContain('noch keinen Beleg');
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const card = store.createCard({ projectId: project.id, columnId, title: 'Getränkeautomat', description: 'Der Preis leuchtet neben dem Münzeinwurf.' });
    store.updateCard({ id: card.id, plannedDueDate: '2027-02-01' });
    store.createCard({ projectId: project.id, columnId, title: 'Bahnhof', description: 'Zwei Gleise und eine Uhr.' });
    const proven = await ask('Wo steht der Preis beim Getränkeautomat?');
    expect(proven.sources.map(source => source.cardId)).toEqual([card.id]);
    expect(proven.answer).toMatch(/Münzeinwurf/);
    const everyday = await ask('Wann ist der Automat dran?');
    expect(everyday.sources.map(source => source.cardId)).toEqual([card.id]);
    expect(everyday.answer).toMatch(/2027/);
    expect((await ask('Super, danke!')).answer).toMatch(/^Allgemein · /);
    const unproven = await ask('Wie viel kostet die Cola auf der Karte Getränkeautomat?');
    expect(unproven.answer).not.toMatch(/\d+(?:[.,]\d+)?\s*(?:€|Euro|Cent)/i);
    // The person asked for the price. The answer must not ask them for it.
    expect(unproven.answer).not.toMatch(/(?:was|wie ?viel)[^.?!]*kost[^.?!]*\?/i);
    expect((await ask('Welcher lustige Name passt zu einem Getränkeautomat?')).answer).not.toContain('noch keinen Beleg');
    expect(store.snapshot(project.id).cards).toHaveLength(2);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 360_000);
