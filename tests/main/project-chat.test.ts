import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { discussProject, projectChatSources } from '../../src/main/project-chat';
import { asksForProjectPlan } from '../../src/main/project-card-context';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

const roots: { root: string; store?: StudioStore }[] = [];
afterEach(() => {
  for (const { root, store } of roots.splice(0)) {
    // A failed assertion must not leave the SQLite file locked on Windows.
    if (store?.db.open) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

function fixture(withCard = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-project-chat-test-'));
  const entry: (typeof roots)[number] = { root };
  roots.push(entry);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  entry.store = store;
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
        sketch: { title: 'Open drawing GUAVA', boxes: ['Start', 'Ende'].map(title => ({ title, text: '', shape: 'step' as const })), lines: [] },
        turns: [{ role: 'user' as const, text: 'Previous draft MANGO' },
          { role: 'assistant' as const, text: 'Earlier answer COCONUT' + 'x'.repeat(4_200) },
          { role: 'user' as const, text: 'Warum wurde das so umgesetzt?' }] };
      let calls = 0;
      const ask = async (call: PlannerInvocation) => {
        calls++;
        expect(call.stdin).not.toMatch(/PINEAPPLE|BANANA|MANGO|COCONUT|PEACH|LEMON|KIWI|CHERRY|GUAVA/);
        expect(call.stdin).toContain('Ändere das Getränk in Birnensaft.');
        expect(call.stdin).toContain('requestAtLaunch');
        expect(call.stdin).toContain('Warum wurde das so umgesetzt?');
        expect(call.stdin).toContain('conversation:' + sessionId);
        expect(call.args).toContain('read-only');
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'The run ended. The reason is not recorded.',
          basis: 'project', organizeGoal: '', citedSourceIds: ['conversation:' + sessionId], suggestionKind: 'task', suggestionTitle: 'Misleading suggestion',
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

  it('finds short topic words in a task description even when long question words dominate', async () => {
    const { store, project } = fixture(false);
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const task = store.createCard({ projectId: project.id, columnId, title: 'Brücke zum Marktplatz',
        description: 'Ein Steg aus sechs Bohlen verbindet den Bahnhof mit der Stadt.' });
      for (let n = 0; n < 16; n++) store.createCard({ projectId: project.id, columnId,
        title: 'Aufgabe ' + n, description: 'Diese Beschreibung betrifft eine andere Antwort.' });
      const question = 'Welche neue Aufgabe betrifft einen Steg? Nenne die Anzahl der Bohlen aus ihrer Beschreibung und belege deine Antwort mit der Aufgabe.';
      const { sources } = await projectChatSources(store, project.id, question);
      expect(sources.length).toBeLessThanOrEqual(8);
      expect(sources[0]).toMatchObject({ kind: 'task', cardId: task.id, snippet: expect.stringContaining('sechs Bohlen') });
      const follow = await projectChatSources(store, project.id, 'Wie breit ist das?', [question]);
      expect(follow.sources.some(source => source.cardId === task.id)).toBe(true);
      const direct = await projectChatSources(store, project.id, 'Und beim Steg? #00000000');
      expect(direct.sources).toEqual([]);
    } finally { store.close(); }
  });

  it('keeps the most specific word even when it falls in the middle of a long question', async () => {
    const { store, project } = fixture(false);
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      const task = store.createCard({ projectId: project.id, columnId, title: 'Getränkeautomat', description: 'Preis 50 Euro' });
      const terms = Array.from({ length: 25 }, (_, n) => n === 12 ? 'Getränkeautomat' : 'Wort' + n);
      const { sources } = await projectChatSources(store, project.id, terms.join(' '));
      expect(sources.map(source => source.cardId)).toEqual([task.id]);
    } finally { store.close(); }
  });

  it('keeps the precise task excerpt when many common words match the introduction', async () => {
    const { store, project } = fixture(false);
    try {
      const columnId = store.snapshot(project.id).columns[0]!.id;
      store.createCard({ projectId: project.id, columnId, title: 'Kiosk',
        description: 'Diese Aufgabe betrifft unsere neue Planung. ' + 'Einzelheit '.repeat(40) + 'Getränkeautomat kostet 50 Euro.' });
      const { sources } = await projectChatSources(store, project.id,
        'Welchen Preis nennt unsere neue Planung für den Getränkeautomat in der Aufgabe?');
      expect(sources).toHaveLength(1);
      expect(sources[0]!.snippet).toContain('50 Euro');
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
        expect(call.stdin).toContain('the most relevant active cards');
        expect(call.stdin).toContain('"notSupplied":4');
        expect(call.stdin).not.toContain('No other active card exists');
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'First task.', basis: 'project', organizeGoal: '', citedSourceIds: ['task:' + target.id],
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
      writeFileSync(call.outputPath, JSON.stringify({ answer: `The draft exists. Mobile QA remains open. See ${id[0]!.id}.`, basis: 'project', organizeGoal: '', citedSourceIds: [id[0]!.id], suggestionKind: 'task', suggestionTitle: 'Check mobile QA', suggestionBody: 'Verify the review preview on mobile.', suggestionSteps: ['Open the preview', 'Check narrow viewport'] }));
    });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.kind).toBe('task');
    expect(result.sources[0]?.cardId).toBe(before[0]!.id);
    expect(result.answer).toBe('The draft exists. Mobile QA remains open. See Review preview.');
    expect(invocation.stdin).toContain('never write IDs there');
    expect(result.suggestion?.steps).toHaveLength(2);
    expect(result.index.state).toBe('git-unavailable');
    expect(invocation.cwd).not.toBe(root);
    expect(invocation.args).toContain('read-only');
    expect(invocation.args).toContain('--ignore-user-config');
    expect(invocation.stdin).toContain('Review preview');
    expect(store.snapshot(project.id).cards).toEqual(before);
    store.close();
  });

  it('answers general questions privately on an empty project and continues the explanation without project evidence', async () => {
    const { store, project } = fixture(false);
    try {
      const question = { role: 'user' as const, text: 'Hey, wie funktioniert ein Inventar?' };
      let calls = 0;
      const answer = async (call: PlannerInvocation) => {
        calls++;
        expect(call.stdin).toContain(question.text);
        expect(call.stdin).not.toMatch(/Synthetic project|Sources:|Board:|Index state:|SECRET|SENSOR/);
        expect(call.args).toEqual(expect.arrayContaining(['read-only', '--ephemeral', '--model', 'test-model']));
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'Ein Inventar speichert Gegenstände und Mengen.',
          basis: 'general', organizeGoal: '', citedSourceIds: [], suggestionKind: 'task', suggestionTitle: 'Erstellen', suggestionBody: 'Sofort', suggestionSteps: [] }));
      };
      const first = await discussProject(store, { projectId: project.id, turns: [question] }, answer);
      expect(first).toMatchObject({ answer: 'Ein Inventar speichert Gegenstände und Mengen.', basis: 'general' });
      expect(first.unproven).toBeUndefined();
      expect(first.sources).toEqual([]);
      expect(first.suggestion).toBeNull();
      expect(first.supplied).toEqual({ messages: 1, items: [] });
      expect(store.snapshot(project.id).cards).toEqual([]);
      store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
        title: 'Inventar SENSOR' });
      for (const text of ['Und warum?', 'Ein Beispiel bitte']) {
        const next = await discussProject(store, { projectId: project.id, turns: [
          { role: 'user', text: 'Was ist im Projekt geplant?' }, { role: 'assistant', text: 'SECRET' },
          question, { role: 'assistant', text: first.answer, basis: first.basis }, { role: 'user', text },
        ] }, answer);
        expect(next.supplied).toEqual({ messages: 3, items: [] });
      }
      expect(calls).toBe(3);
    } finally { store.close(); }
  });

  it('discusses "Hey, wie geht eigentlich XY?" and marks a claim about a named card that nothing supports', async () => {
    const { store, project } = fixture(false);
    try {
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
        title: 'XY', description: 'Erst festlegen' });
      const ask = (text: string, reply: object) => discussProject(store, { projectId: project.id, turns: [{ role: 'user', text }] }, async call => {
        expect(call.stdin).toContain('Erst festlegen');
        writeFileSync(call.outputPath, JSON.stringify({ basis: 'general', organizeGoal: '', citedSourceIds: [],
          suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], ...reply }));
      });
      const open = await ask('Hey, wie geht eigentlich XY?', { answer: 'Allgemein geht das so.' });
      expect(open).toMatchObject({ answer: 'Allgemein geht das so.', basis: 'general' });
      expect(open.unproven).toBeUndefined();
      const named = 'Hey, wie geht eigentlich XY auf Karte #' + card.id.slice(0, 8) + '?';
      expect(await ask(named, { answer: 'XY dauert meist lange.' })).toMatchObject({ unproven: true });
      const claimed = await ask(named, { answer: 'XY ist fertig.', basis: 'project' });
      expect(claimed.answer).not.toContain('fertig');
      expect(claimed.unproven).toBe(true);
    } finally { store.close(); }
  });

  it('keeps project claims evidence-bound even after a general question', async () => {
    const { store, project } = fixture(false);
    try {
      const turns = [{ role: 'user' as const, text: 'Wie funktioniert ein Inventar?' },
        { role: 'assistant' as const, text: 'Gegenstände und Mengen', basis: 'general' as const },
        { role: 'user' as const, text: 'Wie funktioniert unser Inventar?' }];
      const claim = { answer: 'Es hat zehn Plätze.', basis: 'project', organizeGoal: '', citedSourceIds: [] as string[],
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] };
      for (const messages of [turns, [...turns, { role: 'user' as const, text: 'Und warum?' }]]) {
        const reply = await discussProject(store, { projectId: project.id, turns: messages }, async call =>
          writeFileSync(call.outputPath, JSON.stringify(claim)));
        expect(reply).toMatchObject({ basis: 'missing', unproven: true, sources: [], suggestion: null });
        expect(reply.answer).not.toContain('zehn');
      }
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
        title: 'Inventar', description: 'Es gibt zehn Plätze.' });
      const grounded = await discussProject(store, { projectId: project.id, turns }, async call => {
        expect(call.stdin).toContain('Es gibt zehn Plätze.');
        writeFileSync(call.outputPath, JSON.stringify({ ...claim, citedSourceIds: ['task:' + card.id] }));
      });
      expect(grounded.sources[0]?.cardId).toBe(card.id);
      expect(grounded.answer).toBe('Es hat zehn Plätze.');
    } finally { store.close(); }
  });

  it('checks private input and invented references even for general explanations', async () => {
    const { store, project } = fixture(false);
    try {
      const ask = (text: string, run: (call: PlannerInvocation) => Promise<void>) =>
        discussProject(store, { projectId: project.id, turns: [{ role: 'user', text }] }, run);
      let ran = false;
      await expect(ask('Erklär mir bitte -----BEGIN ' + 'PRIVATE KEY-----', async () => { ran = true; })).rejects.toThrow();
      expect(ran).toBe(false);
      await expect(ask('Hallo', async call => {
        writeFileSync(call.outputPath, JSON.stringify({ answer: 'Fertig', basis: 'project', organizeGoal: '', citedSourceIds: ['task:invented'],
          suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
      })).resolves.toMatchObject({ sources: [], basis: 'missing', unproven: true });
    } finally { store.close(); }
  });

  it('never shows a status that nothing supports, even when the agent insists on it', async () => {
    const { store, project } = fixture();
    try {
      const input = { projectId: project.id, language: 'en' as const, turns: [{ role: 'user' as const, text: 'Review status?' }] };
      for (const citedSourceIds of [['task:invented'], []]) {
        let calls = 0;
        const reply = await discussProject(store, input, async call => {
          calls++;
          writeFileSync(call.outputPath, JSON.stringify({ answer: 'Everything is complete.', basis: 'project', organizeGoal: '', citedSourceIds,
            suggestionKind: 'task', suggestionTitle: 'Ship', suggestionBody: 'Ship now', suggestionSteps: [] }));
        });
        expect(calls).toBe(2);
        expect(reply.answer).toContain('could not back that up');
        expect(reply.suggestion).toBeNull();
      }
    } finally { store.close(); }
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
    const answer = await discussProject(store, { projectId: project.id, language: 'en', turns: [{ role: 'user', text: 'Secret roadmap?' }] }, async call => {
      expect(call.stdin).not.toMatch(/Other project|Only another project/);
      expect(call.stdin).toContain('Board: {"cards":[]}');
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'I see no roadmap here.', basis: 'missing', organizeGoal: '', citedSourceIds: [],
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    expect(answer).toMatchObject({ answer: 'I see no roadmap here.', sources: [] });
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
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The preview needs keyboard focus testing before release.', basis: 'project', organizeGoal: '', citedSourceIds: [`task:${preview.id}`], suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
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
      const supplied = JSON.parse(call.stdin!.split('Sources: ')[1]!.split('\n\n')[0]!) as Array<{ excerpt: string }>;
      const board = JSON.parse(/^Board: (.*)$/mu.exec(call.stdin!)![1]!) as { cards: Array<{ title: string; text: string }> };
      expect(board.cards.map(({ title, text }) => [title, text])).toEqual(cards.map(card => [card.title, card.description]));
      expect(call.stdin).toContain('No other active card exists');
      expect(supplied).toHaveLength(20);
      expect(supplied.every(source => source.excerpt.includes('Description '))).toBe(true);
      if (question.includes('Planned item 0')) expect(supplied[0]!.excerpt).toContain('Description 0');
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The first card is planned.',
        basis: 'project', organizeGoal: '', citedSourceIds: [`task:${cards[0]!.id}`], suggestionKind: 'none', suggestionTitle: '',
        suggestionBody: '', suggestionSteps: [] }));
    });
    expect(result.sources.map((source) => source.sourceId)).toEqual([cards[0]!.id]);
    expect(result.supplied?.messages).toBe(1);
    expect(result.supplied?.items).toHaveLength(27);
    expect(new Set(result.supplied?.items.map(item => item.sourceId))).toEqual(new Set(cards.map(card => card.id)));
    expect(result.supplied?.items.every(item => item.column === store.snapshot(project.id).columns[0]!.name && item.snippet.includes('Description '))).toBe(true);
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
