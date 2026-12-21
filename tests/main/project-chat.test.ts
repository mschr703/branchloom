import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { discussProject, projectChatSources } from '../../src/main/project-chat';
import { asksForProjectPlan } from '../../src/main/project-card-context';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(withCard = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-project-chat-test-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  if (withCard) store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review preview', description: 'A first draft exists; mobile QA is still open.' });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  return { root, store, project };
}

describe('project conversation', () => {
  it('uses just the selected run and question for a private explanation and never guesses a nearby session', async () => {
    const { store, project } = fixture();
    try {
      const { id: cardId, columnId } = store.snapshot(project.id).cards[0]!;
      const other = store.createCard({ projectId: project.id, columnId, title: 'Unrelated plan PINEAPPLE' });
      const agentId = store.workflowAgentSettings().agentId!;
      const { id: sessionId } = store.createSession({ cardId, agentId, codexEphemeral: true });
      store.db.prepare("UPDATE sessions SET output='hidden transcript BANANA' WHERE id=?").run(sessionId);
      store.finishSession(sessionId, 'exited', 0);
      const later = store.createSession({ cardId, agentId, codexEphemeral: true });
      store.finishSession(later.id, 'exited', 0);
      const add = store.db.prepare(`INSERT INTO card_conversation_turns
        (id, project_id, card_id, session_id, delivery, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      add.run('selected', project.id, cardId, sessionId, 'started', 'Ändere das Getränk in Birnensaft.', '2026-03-20');
      add.run('other', project.id, cardId, later.id, 'started', 'Wrong launch PEACH', '2026-03-21');
      add.run('pending', project.id, cardId, null, 'prepared', 'Draft LEMON', '2026-03-22');
      add.run('unsure', project.id, cardId, sessionId, 'uncertain', 'Unknown KIWI', '2026-03-23');
      add.run('wrong', project.id, other.id, sessionId, 'started', 'Unrelated CHERRY', '2026-03-24');
      const input = { projectId: project.id, run: { cardId, sessionId },
        turns: [{ role: 'user' as const, text: 'Previous draft MANGO' },
          { role: 'assistant' as const, text: 'Earlier answer COCONUT' + 'x'.repeat(4_200) },
          { role: 'user' as const, text: 'Warum wurde das so umgesetzt?' }] };
      let calls = 0;
      const ask = async (call: PlannerInvocation) => {
        calls++;
        expect(call.stdin).not.toMatch(/PINEAPPLE|BANANA|MANGO|COCONUT|PEACH|LEMON|KIWI|CHERRY/);
        expect(call.stdin).toContain('Ändere das Getränk in Birnensaft.');
        expect(call.stdin).toContain('requestAtLaunch');
        expect(call.stdin).toContain('Warum wurde das so umgesetzt?');
        expect(call.stdin).toContain('conversation:' + sessionId);
        expect(call.args).toContain('read-only');
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'The run ended. The reason is not recorded.',
          citedSourceIds: ['conversation:' + sessionId], suggestionKind: 'task', suggestionTitle: 'Misleading suggestion',
          suggestionBody: 'Do not start this', suggestionSteps: [] }));
      };
      const answer = await discussProject(store, input, ask);
      expect(answer.sources).toMatchObject([{ cardId, sessionId, kind: 'conversation' }]);
      expect(answer.suggestion).toBeNull();
      expect(answer.supplied?.messages).toBe(1);
      await expect(discussProject(store, { ...input, run: { sessionId, cardId: other.id } }, ask)).rejects.toThrow();
      await expect(discussProject(store, { ...input, projectId: 'other' }, ask)).rejects.toThrow();
      expect(calls).toBe(1);
    } finally { store.close(); }
  });

  it('recognizes plain-language project overview questions while keeping specific-card questions scoped', () => {
    for (const question of ['Was ist bisher geplant?', 'Was haben wir geplant?',
      'Woran arbeiten wir gerade?', 'What is planned for the project?',
      'hey was haben wir in dem projekt eigentlich', 'hey was haben wir in dem projekt',
      'Hey, was haben wir eigentlich im Projekt?', 'Was haben wir im Projekt?'])
      expect(asksForProjectPlan(question)).toBe(true);
    for (const question of ['Was ist für diese Karte geplant?', 'Was haben wir im Projekt zu Login?',
      'Was haben wir in dem Projekt für diese Karte?', 'Hey, was haben wir eigentlich im Projekt zu Zahlungen?'])
      expect(asksForProjectPlan(question)).toBe(false);
  });
  it('matches short technical names and scopes explicit card IDs to the current project', async () => {
    const { store, project } = fixture(false);
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const card = store.createCard({ projectId: project.id, columnId, title: 'API' });
      store.createCard({ projectId: project.id, columnId, title: 'Billing' });
      for (const text of ['API?', '#' + card.id.slice(0, 6), 'Status ' + card.id]) {
        const { sources } = await projectChatSources(store, project.id, text);
        expect(sources.map(item => item.sourceId)).toEqual([card.id]);
      }
      expect((await projectChatSources(store, project.id, 'Status #00000000')).sources).toEqual([]);
    } finally { store.close(); }
  });

  it('reports the inventory cap and retains named cards even at the end of a large board', async () => {
    const { store, project } = fixture(false);
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const cards = store.db.transaction(() => Array.from({ length: 304 }, (_, index) =>
        store.createCard({ projectId: project.id, columnId, title: 'Feature ' + index, description: 'Plan ' + index })))();
      const target = cards[0]!;
      const result = await discussProject(store, { projectId: project.id,
        turns: [{ role: 'user', text: 'Project plan including Feature 0?' }] }, async call => {
        expect(call.stdin).toContain('Only a selection');
        expect(call.stdin).not.toContain('covers every saved card');
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'First task.', citedSourceIds: ['task:' + target.id],
          suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
      });
      expect(result.supplied?.items).toHaveLength(300);
      expect(result.supplied?.totalCards).toBe(304);
      expect(result.sources[0]?.snippet).toContain('Plan 0');
    } finally { store.close(); }
  });

  it('uses bounded local evidence, cites it and leaves the board unchanged', async () => {
    const { root, store, project } = fixture();
    const before = store.snapshot(project.id).cards;
    let invocation!: PlannerInvocation;
    const result = await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'What is the review preview status?' }] }, async (call) => {
      invocation = call;
      const id = JSON.parse(call.stdin!.split('Sources: ')[1]!.split('\n\n')[0]!) as Array<{ id: string }>;
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The draft exists; mobile QA remains open.', citedSourceIds: [id[0]!.id], suggestionKind: 'task', suggestionTitle: 'Check mobile QA', suggestionBody: 'Verify the review preview on mobile.', suggestionSteps: ['Open the preview', 'Check narrow viewport'] }));
    });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.kind).toBe('task');
    expect(result.suggestion?.steps).toHaveLength(2);
    expect(result.index.state).toBe('git-unavailable');
    expect(invocation.cwd).not.toBe(root);
    expect(invocation.args).toContain('read-only');
    expect(invocation.args).toContain('--ignore-user-config');
    expect(invocation.stdin).toContain('Review preview');
    expect(store.snapshot(project.id).cards).toEqual(before);
    store.close();
  });

  it('does not run a model or invent status without sources', async () => {
    const { store, project } = fixture(false);
    const result = await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'What is finished?' }] }, async () => { throw new Error('must not run'); });
    expect(result.sources).toEqual([]);
    expect(result.answer).toContain('no indexed project sources');
    store.close();
  });

  it('rejects invented citations and hides unsupported model output', async () => {
    const { store, project } = fixture();
    const input = { projectId: project.id, turns: [{ role: 'user' as const, text: 'Review status?' }] };
    await expect(discussProject(store, input, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Done.', citedSourceIds: ['task:invented'], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    })).rejects.toThrow('not supplied');
    const answer = await discussProject(store, input, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Everything is complete.', citedSourceIds: [], suggestionKind: 'task', suggestionTitle: 'Ship', suggestionBody: 'Ship now', suggestionSteps: [] }));
    });
    expect(answer.answer).toContain('could not verify');
    expect(answer.suggestion).toBeNull();
    store.close();
  });

  it('does not hand indexed secrets to the model', async () => {
    const { store, project } = fixture(false);
    const marker = `-----BEGIN ${'PRIVATE'} KEY-----`;
    store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Private key', description: `${marker}\nsynthetic\n-----END ${'PRIVATE'} KEY-----` });
    await expect(discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'Private key?' }] }, async () => { throw new Error('must not run'); })).rejects.toThrow();
    store.close();
  });

  it('keeps sources inside the selected project', async () => {
    const { root, store, project } = fixture(false);
    const otherPath = join(root, 'other');
    mkdirSync(otherPath);
    const other = store.createProject({ name: 'Other project', path: otherPath });
    store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Secret roadmap', description: 'Only another project has this.' });
    const answer = await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'Secret roadmap?' }] }, async () => { throw new Error('must not run'); });
    expect(answer.sources).toEqual([]);
    expect(answer.answer).toContain('no indexed project sources');
    store.close();
  });

  it('finds earlier project evidence for a referential follow-up without carrying it into a new topic', async () => {
    const { store, project } = fixture(false);
    const columnId = store.snapshot(project.id).columns[0]!.id;
    for (let index = 0; index < 12; index++) {
      store.createCard({ projectId: project.id, columnId, title: `Unrelated item ${index}`, description: 'More work is needed.' });
    }
    const preview = store.createCard({ projectId: project.id, columnId, title: 'Preview accessibility', description: 'The preview needs keyboard focus testing before release.' });
    const billing = store.createCard({ projectId: project.id, columnId, title: 'Billing export', description: 'The invoice export still needs a CSV test.' });
    const earlier = 'What is the preview accessibility status?';
    const followUp = await projectChatSources(store, project.id, 'Why is that needed?', [earlier]);
    expect(followUp.sources.some((source) => source.sourceId === preview.id)).toBe(true);
    expect(followUp.sources.some((source) => source.sourceId === billing.id)).toBe(false);

    const reply = await discussProject(store, { projectId: project.id, turns: [
      { role: 'user', text: earlier },
      { role: 'assistant', text: 'Keyboard focus testing is open.' },
      { role: 'user', text: 'Why is that needed?' },
    ] }, async (call) => {
      const supplied = JSON.parse(call.stdin!.split('Sources: ')[1]!.split('\n\n')[0]!) as Array<{ id: string }>;
      expect(supplied.map((source) => source.id)).toContain(`task:${preview.id}`);
      expect(supplied.map((source) => source.id)).not.toContain(`task:${billing.id}`);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The preview needs keyboard focus testing before release.', citedSourceIds: [`task:${preview.id}`], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    expect(reply.sources.map((source) => source.sourceId)).toContain(preview.id);

    const newTopic = await projectChatSources(store, project.id, 'What is the billing export status?', [earlier]);
    expect(newTopic.sources.some((source) => source.sourceId === billing.id)).toBe(true);
    expect(newTopic.sources.some((source) => source.sourceId === preview.id)).toBe(false);
    store.close();
  });

  it.each([
    'Was ist bisher im Projekt geplant, besonders bei Planned item 0?',
    'hey was haben wir in dem projekt',
  ])('includes every project card instead of the latest eight index hits for "%s"', async (question) => {
    const { store, project } = fixture(false);
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const cards = Array.from({ length: 27 }, (_, index) => store.createCard({ projectId: project.id,
      columnId, title: `Planned item ${index}`, description: `Description ${index}` }));
    const result = await discussProject(store, { projectId: project.id,
      turns: [{ role: 'user', text: question }] }, async (call) => {
      const supplied = JSON.parse(call.stdin!.split('Sources: ')[1]!.split('\n\n')[0]!) as Array<{ id: string }>;
      expect(supplied).toHaveLength(cards.length);
      expect(supplied.map((source) => source.id)).toEqual(cards.map((card) => `task:${card.id}`));
      const excerpts = supplied.map((source) => (source as { excerpt: string }).excerpt);
      expect(excerpts.filter((excerpt) => excerpt.includes('Plantext im kompakten Überblick ausgelassen'))).toHaveLength(7);
      expect(excerpts.filter((excerpt) => excerpt.includes('Description '))).toHaveLength(20);
      if (question.includes('Planned item 0')) expect(excerpts[0]).toContain('Description 0');
      expect(excerpts.slice(1).some((excerpt) => excerpt.includes('Plantext im kompakten Überblick ausgelassen'))).toBe(true);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The first card is planned.',
        citedSourceIds: [`task:${cards[0]!.id}`], suggestionKind: 'none', suggestionTitle: '',
        suggestionBody: '', suggestionSteps: [] }));
    });
    expect(result.sources.map((source) => source.sourceId)).toEqual([cards[0]!.id]);
    expect(result.supplied?.messages).toBe(1);
    expect(result.supplied?.items).toHaveLength(27);
    expect(result.supplied?.items[0]).toMatchObject({ sourceId: cards[0]!.id, column: store.snapshot(project.id).columns[0]!.name });
    expect(result.supplied?.items.filter(item => item.snippet.includes('Plantext im kompakten Überblick ausgelassen'))).toHaveLength(7);
    store.close();
  });

  it('requires the configured agent to be available before invoking it', async () => {
    const { store, project } = fixture();
    store.saveWorkflowAgentSettings({ agentId: null, model: null, effort: null });
    await expect(discussProject(store, { projectId: project.id, turns: [{ role: 'user', text: 'Review status?' }] }, async () => { throw new Error('must not run'); }))
      .rejects.toThrow('Choose a workflow agent');
    store.close();
  });
});
