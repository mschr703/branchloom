import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { addCardContextReference } from '../../src/main/card-context';
import { keepDecision, projectDecisions } from '../../src/main/decisions';
import { createReviewComment, previewCardDiff } from '../../src/main/diff-review';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { createReviewRuleFromComment, updateReviewRule } from '../../src/main/review-rules';
import { recordAgentHandoff } from '../../src/main/run-handoff';
import { DONE_MARKER, REVIEW_PASS_MARKER } from '../../src/main/run-markers';
import { cardStartParts, composeStart, rulesPart, type StartRequest } from '../../src/main/start-package';
import { ProjectGoals } from '../../src/main/project-goals';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, recordTaskRevisionInLaunch, taskRevisionHistory } from '../../src/main/task-revisions';
import { createWhiteboardEdge, createWhiteboardNode } from '../../src/main/whiteboard';
import { START_TEXT_LIMIT, ruleVersions, type StartPartChoice } from '../../src/shared/start-package';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const done of cleanup.splice(0)) done(); });

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, encoding: 'utf8', windowsHide: true }).trim();
const times = (text: string, part: string) => text.split(part).length - 1;
const secret = 'ghp_' + 'a'.repeat(25);

function fixture(description = 'Jedes Beet zeigt den Tag der nächsten Ernte.') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-start-package-'));
  const repo = join(root, 'garden');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'beds.ts'), 'export const beds = 3;\n');
  writeFileSync(join(repo, 'plan.md'), 'Beete\n');
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Baseline');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });
  const project = store.createProject({ name: 'Garden', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Erntetag am Beet anzeigen', description });
  const agent = store.saveAgent({ name: 'Fixture', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const start = (request: Partial<StartRequest> = {}, leaveOut: StartPartChoice[] = []) => composeStart(cardStartParts(store,
    { cardId: card.id, checkout: { path: repo, ownFolder: false }, ...request }), leaveOut);
  const other = (title: string) => store.createCard({ projectId: project.id, columnId, title });
  const run = (state: 'exited' | 'failed' = 'exited') => {
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    store.finishSession(session.id, state, state === 'exited' ? 0 : 1);
    return session;
  };
  const worktree = () => {
    const tree = ensureCardWorktree(store, card.id);
    writeFileSync(join(tree.path, 'src', 'beds.ts'), 'export const beds = 4;\n');
    git(tree.path, 'commit', '-qam', 'More beds');
    return { path: tree.path, ownFolder: true };
  };
  const comment = (body: string) => createReviewComment(store, { cardId: card.id, body, filePath: 'src/beds.ts', side: 'new', line: 1,
    fingerprint: previewCardDiff(store, card.id)!.fingerprint });
  const rule = (body: string) => createReviewRuleFromComment(store, { projectId: project.id, sourceKind: 'diff', sourceId: comment(body).id });
  const question = (text: string, answer: string, at: string, revision = 0) => {
    const session = run(), id = randomUUID(), answerId = randomUUID();
    store.db.prepare('INSERT INTO agent_question_answers (id, project_id, answer, created_at) VALUES (?, ?, ?, ?)').run(answerId, project.id, answer, at);
    store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at, answer_id, delivery, delivered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?)`).run(id, project.id, card.id, session.id, randomUUID(), revision, text, at, answerId, at);
    return id;
  };
  const qa = (status: 'passed' | 'failed', head: string, url = 'http://localhost:4173/beds?token=x') => {
    const at = new Date(Date.now() + 1000).toISOString();
    const diagnostics = status === 'failed' ? [{ id: randomUUID(), kind: 'console', message: 'beds is undefined', pageUrl: url, sourceUrl: null, line: null, capturedAt: at }] : [];
    store.db.prepare(`INSERT INTO card_qa_reports (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json, viewport_width, viewport_height, git_evidence_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1440, 900, ?)`).run(randomUUID(), card.id, project.id, url, at, at, status, JSON.stringify(diagnostics),
      JSON.stringify({ scope: 'project', startHead: head, endHead: head, dirtyAtStart: false, dirtyAtEnd: false, state: 'clean' }));
  };
  const revise = (next: string, reason: string) => confirmTaskRevision(store, { projectId: project.id, cardId: card.id, title: store.card(card.id).title,
    description: next, reason, expectedContentRevision: taskRevisionHistory(store, { projectId: project.id, cardId: card.id }).contentRevision }).revisions[0]!;
  const split = (parentId: string, ...children: string[]) => children.forEach((id, position) => store.db.prepare(
    'INSERT INTO card_splits (id, parent_card_id, child_card_id, position, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(randomUUID(), parentId, id, position, new Date().toISOString()));
  const decide = (what: string, why = '', replaces: string[] = []) => keepDecision(store, { projectId: project.id, what, why, replaces, language: 'de' });
  return { store, repo, project, card, agent, start, other, run, worktree, comment, rule, question, qa, revise, split, decide };
}

describe('what a card hands to an agent', () => {
  it('delivers every part of a complete card exactly once', () => {
    const f = fixture();
    f.store.updateCard({ id: f.card.id, planningArea: 'Übersicht', labels: ['Oberfläche', 'Ernte'], nextStep: 'Beet 4 prüfen' });
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Der Erntetag steht an jedem Beet.' });
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Ohne Aussaat steht dort kein Datum.' });
    const parent = f.other('Beetübersicht'), sibling = f.other('Gießplan anzeigen');
    f.split(parent.id, f.card.id, sibling.id);
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'file', target: 'plan.md' });
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'url', target: 'https://docs.example.com/harvest?session=1#top' });
    const own = createWhiteboardNode(f.store, { projectId: f.project.id, title: f.card.title, description: f.card.description, x: 0, y: 0,
      reference: { kind: 'card', cardId: f.card.id } });
    const sketch = createWhiteboardNode(f.store, { projectId: f.project.id, title: 'Erntekalender', description: 'Zeigt zwölf Wochen', x: 200, y: 0 });
    const arrow = createWhiteboardEdge(f.store, { projectId: f.project.id, sourceId: own.id, targetId: sketch.id, label: 'liefert Daten' });
    f.store.db.prepare('INSERT INTO whiteboard_edge_cards (edge_id, card_id, created_at) VALUES (?, ?, ?)').run(arrow.id, f.card.id, arrow.createdAt);
    f.question('Auch im Winter?', 'Nein, nur bis Oktober.', '2026-12-20T10:00:00.000Z');
    const checkout = f.worktree();
    f.rule('Datumsangaben immer über die Sprachdatei.');
    f.comment('Hier fehlt das vierte Beet.');

    const { text, parts, left, surplus } = f.start({ checkout, ownTask: 'Beginne mit Beet 1.' });
    for (const once of ['Erntetag am Beet anzeigen\n', 'Jedes Beet zeigt den Tag der nächsten Ernte.', 'Beginne mit Beet 1.',
      'Done when:', '1. Der Erntetag steht an jedem Beet.', '2. Ohne Aussaat steht dort kein Datum.', 'Area: Übersicht · Labels: Oberfläche, Ernte',
      'Beet 4 prüfen', 'Beetübersicht', 'Gießplan anzeigen', 'plan.md', 'https://docs.example.com/harvest', 'Zeigt zwölf Wochen',
      'liefert Daten', 'Auch im Winter?', 'Nein, nur bis Oktober.', 'Hier fehlt das vierte Beet.'])
      expect([once, times(text, once)]).toEqual([once, 1]);
    // A rule keeps the wording of the comment it came from, so that comment repeats it on purpose until the code changes.
    expect(text).toContain('Project rules from the user:\n- Datumsangaben immer über die Sprachdatei.');
    expect(text).toContain('src/beds.ts:1');
    expect(text).toContain('- "Erntekalender": Zeigt zwölf Wochen\n- this card -> "Erntekalender" (liefert Daten). This arrow stands for this card.');
    expect(text).not.toMatch(/session=1|#top|\[whiteboard|shape:|[a-f0-9]{40}/);
    expect(parts.map((part) => [part.id, part.count])).toEqual([['title', undefined], ['area', undefined], ['description', undefined], ['own-task', undefined],
      ['criteria', 2], ['next-step', undefined], ['split', 1], ['findings', 2], ['answers', 1], ['references', 2], ['rules', 1], ['whiteboard', 2]]);
    expect(parts.reduce((sum, part) => sum + part.characters, 0)).toBeLessThanOrEqual(text.length);
    expect([left, surplus]).toEqual([[], 0]);
  });

  it('tells an agent in a copy of its own that other cards can be in work', () => {
    const f = fixture(), note = 'Other cards can be worked on at the same time';
    expect(f.start().text).not.toContain(note);
    // The preview already says it while the start still has to make the folder.
    const planned = f.start({ checkout: { path: f.repo, ownFolder: false, creates: true } }).text;
    const checkout = f.worktree();
    const own = f.start({ checkout }).text;
    expect(own.startsWith('Work on this card in the current project folder.\nYou work in your own copy of the project.')).toBe(true);
    expect([times(own, note), times(planned, note)]).toEqual([1, 1]);
    const talk = f.start({ checkout, earlier: ['Zeig auch das Datum.'], ownTask: 'Und den Wochentag.' }).text;
    expect([times(talk, note), talk.includes('preserve unrelated changes')]).toEqual([1, true]);
    // A review only reads what is there, and there is just one open game.
    expect(f.start({ checkout, review: { stage: 'Prüfen', targetHead: 'a', sourceHead: 'b', diff: '+ 1' } }).text).not.toContain(note);
    expect(f.start({ checkout, inGame: true }).text).not.toContain(note);
  });

  it('tells what the card is good for as long as its goal is open', () => {
    const f = fixture(), goals = new ProjectGoals(f.store, () => undefined), projectId = f.project.id, other = f.other('Gießplan anzeigen');
    const part = (cardId: string, signs: number[]) => ({ key: cardId, cardId, title: '', description: '', points: [], after: [], signs });
    const proposal = { title: 'Garten planen', text: 'Alle sehen, was wann dran ist.', signs: ['Man sieht den Erntetag.', 'Man sieht den Gießtag.'], parts: [part(f.card.id, [0]), part(other.id, [1])] };
    const goalId = goals.handle({ projectId, action: 'propose', proposal }).goalId!;
    expect(f.start().text).not.toContain('Garten planen');
    goals.handle({ projectId, action: 'create', goalId, proposal });
    expect(f.start().text).toContain('This card is one step towards a goal: Garten planen\nAlle sehen, was wann dran ist.\nIt helps to reach this:\n- Man sieht den Erntetag.\n'
      + 'Other cards do the rest, their work does not belong to this task:\n- Gießplan anzeigen');
    expect(f.start({}, ['goal']).text).not.toContain('Garten planen');
    goals.handle({ projectId, action: 'reach', goalId });
    expect(f.start().text).not.toContain('Garten planen');
  });

  it('adds no empty headings to an empty card', () => {
    const f = fixture('');
    expect(f.start().text).toBe('Work on this card in the current project folder.\n\nTask: Erntetag am Beet anzeigen');
  });

  it('keeps the title with a task of their own and never repeats the description', () => {
    const f = fixture();
    const alone = f.start({ ownTask: 'Nur Beet 2.' }, ['description']);
    expect(alone.text).toContain('Task: Erntetag am Beet anzeigen');
    expect(alone.text).toContain('Nur Beet 2.');
    expect(alone.text).not.toContain('Jedes Beet zeigt');
    expect(alone.left).toEqual([{ id: 'description', reason: 'chosen' }]);
    const copied = f.start({ ownTask: `${f.card.description}\r\nBeginne mit Beet 1.` });
    expect(times(copied.text, 'Jedes Beet zeigt')).toBe(1);
    // Without a task of their own nobody can drop the only task there is.
    expect(f.start({}, ['description']).text).toContain('Jedes Beet zeigt');
    const short = fixture('Beet');
    expect(short.start({ ownTask: 'Ein Beet umgraben' }).text).toContain('\n\nBeet\n\n');
  });

  it('says it once when title, description and request are the same words', () => {
    const f = fixture('Erntetag am Beet anzeigen');
    expect(times(f.start().text, 'Erntetag am Beet anzeigen')).toBe(1);
    const asked = f.start({ ownTask: 'Erntetag am Beet anzeigen', earlier: [] }).text;
    expect(times(asked, 'Erntetag am Beet anzeigen')).toBe(1);
    expect(asked).toContain('Latest user request:\nErntetag am Beet anzeigen');
  });

  it('asks for a check of every criterion and never shortens the list', () => {
    const f = fixture();
    for (let index = 1; index <= 30; index++) createCardCriterion(f.store, { cardId: f.card.id, text: `Punkt ${index} ${'x'.repeat(400)}` });
    const { text, parts } = f.start();
    expect(text).toContain('30. Punkt 30 ');
    expect(text).toContain('Check each point yourself before you finish. Say which ones you could not check.');
    // Otherwise a card whose only point needs a look at the game never gets its mark, and another run changes nothing about that.
    expect(text).toContain('leave it open for them. That alone does not make your work incomplete.');
    expect(parts.find((part) => part.id === 'criteria')?.count).toBe(30);
  });
});

describe('findings of the current state', () => {
  it('leaves comments on an older state at home', () => {
    const f = fixture();
    const checkout = f.worktree();
    f.comment('Alter Hinweis.');
    expect(f.start({ checkout }).text).toContain('- src/beds.ts:1 (new side): Alter Hinweis.');
    // The project folder does not contain the commented change.
    expect(f.start().text).not.toContain('Alter Hinweis.');
    writeFileSync(join(checkout.path, 'src', 'beds.ts'), 'export const beds = 5;\n');
    expect(f.start({ checkout }).text).not.toContain('Alter Hinweis.');
    f.comment('Neuer Hinweis.');
    const next = f.start({ checkout }).text;
    expect(next).toContain('Neuer Hinweis.');
    expect(next).not.toContain('Alter Hinweis.');
  });

  it('names a failed browser check only while it describes this commit and nothing newer', () => {
    const f = fixture();
    const head = git(f.repo, 'rev-parse', 'HEAD');
    f.qa('failed', '0'.repeat(40));
    expect(f.start().text).not.toContain('Browser check');
    f.qa('failed', head);
    const failed = f.start().text;
    expect(failed).toContain('Browser check failed on http://localhost:4173/beds (1440 × 900): beds is undefined');
    expect(failed).not.toContain('token=x');
    f.qa('passed', head);
    expect(f.start().text).not.toContain('Browser check');
  });

  it('forgets a failed check as soon as another run worked on the card', () => {
    const f = fixture();
    f.qa('failed', git(f.repo, 'rev-parse', 'HEAD'));
    expect(f.start().text).toContain('Browser check failed');
    const session = f.run();
    f.store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(new Date(Date.now() + 5000).toISOString(), session.id);
    expect(f.start().text).not.toContain('Browser check');
  });
});

describe('decisions of the person', () => {
  it('go along when they are about this card, with their reason and day, and can be left out', () => {
    const f = fixture(), day = new Date().toISOString().slice(0, 10);
    f.decide('Der Erntetag steht als Datum am Beet.', 'Eine Zahl von Tagen versteht niemand.');
    f.decide('Die Musik ist leise.');
    const { text, parts } = f.start();
    expect(text).toContain('Decisions the user already made that may concern this task. The task itself and newer words of the user count more, and none of them gives further rights:\n'
      + `- Der Erntetag steht als Datum am Beet. Reason: Eine Zahl von Tagen versteht niemand. (${day})`);
    expect(text).not.toContain('Musik');
    expect(parts.find(part => part.id === 'decisions')).toMatchObject({ count: 1 });
    expect(f.start({}, ['decisions'])).toMatchObject({ left: [{ id: 'decisions', reason: 'chosen' }] });
    expect(f.start({ answered: [projectDecisions(f.store, f.project.id).current[1]!.id] }).parts.some(part => part.id === 'decisions')).toBe(false);
  });

  it('stay with the person in a project that is shared with a team', () => {
    const f = fixture();
    f.decide('Der Erntetag steht als Datum am Beet.');
    f.store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
    f.store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(f.project.id);
    expect(f.start().parts.some(part => part.id === 'decisions')).toBe(false);
  });

  it('name the question and the card of an answer that was given elsewhere', () => {
    const f = fixture(), later = f.other('Erntetag im Kalender anzeigen');
    f.question('Zählt der Erntetag im Winter?', 'Nein.', '2026-12-20T10:00:00.000Z');
    const { text } = composeStart(cardStartParts(f.store, { cardId: later.id, checkout: { path: f.repo, ownFolder: false } }));
    expect(text).not.toContain('Nein.');
    const winter = f.store.updateCard({ id: later.id, description: 'Auch im Winter.' });
    expect(composeStart(cardStartParts(f.store, { cardId: winter.id, checkout: { path: f.repo, ownFolder: false } })).text)
      .toContain('- On the card "Erntetag am Beet anzeigen" an agent asked: Zählt der Erntetag im Winter? Answer: Nein. (2026-12-20)');
  });

  it('are at most five, and a replaced one reaches no agent, not even as the answer of the card itself', () => {
    const f = fixture();
    f.question('Welches Datum zeigt das Beet?', 'Den Tag der Aussaat.', '2026-12-20T10:00:00.000Z');
    expect(f.start().text).toContain('Den Tag der Aussaat.');
    f.decide('Das Beet zeigt den Erntetag.', '', [projectDecisions(f.store, f.project.id).current[0]!.id]);
    expect(f.start().text).not.toContain('Den Tag der Aussaat.');
    for (let index = 0; index < 6; index++) f.decide(`Am Beet steht Zeile ${index}.`);
    const { parts, left } = f.start();
    expect(parts.find(part => part.id === 'decisions')).toMatchObject({ count: 5 });
    expect(left).toEqual([{ id: 'decisions', reason: 'size', count: 2 }]);
  });
});

describe('answers, sources and rules', () => {
  it('passes the five newest answers, oldest first, and marks answers to an earlier text', () => {
    const f = fixture();
    const ids = [1, 2, 3, 4, 5, 6].map((day) => f.question(`Frage ${day}?`, `Antwort ${day}`, `2026-12-0${day}T10:00:00.000Z`, day === 2 ? -1 : 0));
    const { text, parts, left } = f.start();
    expect(text).not.toContain('Frage 1?');
    expect(text.indexOf('Frage 2? Antwort 2')).toBeLessThan(text.indexOf('Frage 6? Antwort 6'));
    expect(text).toContain('- Frage 2? Antwort 2 (given before the card last changed)');
    expect(parts.find((part) => part.id === 'answers')?.count).toBe(5);
    expect(left).toEqual([{ id: 'answers', reason: 'size', count: 1 }]);
    // An answer the person already chose as project knowledge is not sent twice.
    expect(f.start({ answered: [ids[5]!] }).text).not.toContain('Frage 6?');
  });

  it('marks an answer only after the card asks for something else, not after somebody sorted it', () => {
    const f = fixture(), answer = '- Welches Datum zeigt das Beet? Den Erntetag.';
    f.question('Welches Datum zeigt das Beet?', 'Den Erntetag.', '2026-12-20T10:00:00.000Z');
    f.store.updateCard({ id: f.card.id, labels: ['später'] });
    expect(f.start().text).toContain(answer);
    expect(f.start().text).not.toContain('given before');
    f.store.updateCard({ id: f.card.id, description: 'Auch im Winter.' });
    expect(f.start().text).toContain(`${answer} (given before the card last changed)`);
  });

  it('names sources without reading them and skips a missing file', () => {
    const f = fixture();
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'file', target: 'plan.md' });
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'folder', target: 'src' });
    rmSync(join(f.repo, 'plan.md'));
    expect(f.start().text).toMatch(/Read first if needed:\n- src\/$/);
  });

  it('keeps all enabled rules and skips disabled rules', () => {
    const f = fixture();
    f.worktree();
    const off = f.rule('Ausgeschaltet.');
    updateReviewRule(f.store, { projectId: f.project.id, id: off.id, enabled: false });
    f.rule('R'.repeat(1900));
    f.rule('L'.repeat(1500));
    f.rule('Kurze Regel.');
    const { text, left } = f.start();
    expect(text).not.toContain('Ausgeschaltet.');
    expect(text).toContain('- Kurze Regel.');
    expect(text).toContain('L'.repeat(1500));
    expect(text).toContain('R'.repeat(1900));
    expect(left).toEqual([]);
    expect(() => f.start({}, ['rules' as never])).toThrow('nicht weglassen');
  });

  it('blocks incomplete or sensitive rules, counts mandatory overflow and never records their words', () => {
    const rules = Array.from({ length: 30 }, (_, at) => 'Rule ' + at + ' ' + 'x'.repeat(1200));
    const full = composeStart([rulesPart(rules)]);
    expect(full.parts).toMatchObject([{ id: 'rules', count: 30, version: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(JSON.stringify(full.parts)).not.toContain('Rule 29');
    expect(full.text).toContain(rules[29]);
    expect(full.surplus).toBeGreaterThan(0);
    expect(() => rulesPart(['One'], 3)).toThrow('unvollständig');
    expect(() => composeStart([rulesPart(['Keep ' + secret])])).toThrow('Projektregeln');
  });

  it('validates the preview even for a newly added or deleted rule and stamps only the surviving text', () => {
    const parts = [rulesPart(['Green'])];
    const preview = composeStart(parts);
    const expected = ruleVersions(preview.parts);
    expect(composeStart([...parts, { id: 'whiteboard', text: 'optional' }], ['whiteboard'], expected).parts).toEqual(preview.parts);
    expect(() => composeStart([rulesPart(['Brown'])], [], expected)).toThrow('Vorschau');
    expect(() => composeStart([], [], expected)).toThrow('Vorschau');
    expect(() => composeStart(parts, [], ruleVersions([]))).toThrow('Vorschau');
    const changed = composeStart([rulesPart(['Brown'])]);
    expect(changed.parts[0]!.version).not.toEqual(preview.parts[0]!.version);
  });
});

describe('a task that changed', () => {
  it('names the reason only when an earlier run knew the old task', () => {
    const f = fixture();
    f.revise('Jedes Beet zeigt die Kalenderwoche der Ernte.', 'Tage sind zu genau.');
    expect(f.start().text).not.toContain('Tage sind zu genau.');
    f.run();
    f.revise('Jedes Beet zeigt den Monat der Ernte.', 'Wochen versteht niemand.');
    const text = f.start().text;
    expect(text).toContain('Wochen versteht niemand.');
    expect(times(text, 'Jedes Beet zeigt den Monat der Ernte.')).toBe(1);
    expect(times(text, 'Erntetag am Beet anzeigen')).toBe(1);
  });

  it('keeps the reason after a planning change and drops it once a run finished with it', () => {
    const f = fixture();
    f.run();
    const revision = f.revise('Jedes Beet zeigt die Kalenderwoche der Ernte.', 'Tage sind zu genau.');
    f.store.updateCard({ id: f.card.id, planningArea: 'Übersicht' });
    expect(f.start().text).toContain('Tage sind zu genau.');
    const stopped = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
    recordTaskRevisionInLaunch(f.store, { revisionId: revision.id, cardId: f.card.id, sessionId: stopped.id });
    f.store.finishSession(stopped.id, 'failed', 1);
    expect(f.start().text).toContain('Tage sind zu genau.');
    f.store.db.prepare("UPDATE task_revisions SET delivery = 'prepared', target_session_id = NULL").run();
    const done = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
    recordTaskRevisionInLaunch(f.store, { revisionId: revision.id, cardId: f.card.id, sessionId: done.id });
    f.store.finishSession(done.id, 'exited', 0);
    expect(f.start().text).not.toContain('Tage sind zu genau.');
  });
});

describe('Whiteboard notes', () => {
  it('drops the box of the card when the description already says the same', () => {
    const f = fixture();
    const box = (description: string) => createWhiteboardNode(f.store, { projectId: f.project.id, title: f.card.title, description, x: 0, y: 0,
      reference: { kind: 'card', cardId: f.card.id } });
    box(f.card.description);
    expect(f.start().text).not.toContain('Whiteboard');
    box('Mit einem kleinen Kalender.');
    expect(f.start().text).toContain('Mit einem kleinen Kalender.');
  });
});

describe('steps and reviews', () => {
  it('gives a workflow step its place, its instruction and the end marker', () => {
    const f = fixture();
    const { text } = f.start({ stage: { name: 'Bauen', number: 2, total: 3, instruction: 'Zuerst die Tests.' } });
    expect(text).toContain('Current stage: Bauen (step 2 of 3)');
    expect(text).toContain('Zuerst die Tests.');
    expect(text).toContain(`make ${DONE_MARKER} the exact final line`);
    expect(times(text, 'Erntetag am Beet anzeigen')).toBe(1);
  });

  it('hands over the points of a design review and leaves the next step of the card out', () => {
    const f = fixture();
    f.store.updateCard({ id: f.card.id, nextStep: 'Beet 4 prüfen' });
    const design = { about: 'design' as const, command: null, reason: 'Schwer lesbar.', points: [{ place: 'src/beds.css', text: 'Die Textfarbe nehmen.' }, { place: null, text: 'Leeres Beet zeigen.' }] };
    const { text, parts } = f.start({ rework: [design] });
    expect(parts.map(part => part.id)).toEqual(['title', 'description', 'rework']);
    expect(text).toContain('Work on them and on nothing else:\nThe design:\n1. src/beds.css: Die Textfarbe nehmen.\n2. Leeres Beet zeigen.\nWhat the reviewer said overall: Schwer lesbar.');
    expect(text).toContain('If the earlier work on this card was committed, commit your corrections the same way.');
    expect(text).not.toContain('Beet 4 prüfen');
    expect(text).not.toMatch(/npm run|a test/);
    expect(f.start().text).toContain('Beet 4 prüfen');
    // What another program wrote is checked like everything else that goes along.
    expect(() => f.start({ rework: [{ ...design, reason: 'Zu blass.', points: [{ place: null, text: `Nimm ${secret}` }] }] })).toThrow('Punkte der Prüfung');
  });

  it('says what a failed or a missing test is about and never lets a test be weakened', () => {
    const f = fixture(), command = 'npm run test';
    const failed = { about: 'failed' as const, command, reason: 'Die Summe ist falsch.', points: [{ place: 'src/beds.ts', text: 'Ein Beet nur einmal zählen.' }] };
    const { text } = f.start({ rework: [failed] });
    expect(text).toContain('The test "npm run test" failed on this work:\n1. src/beds.ts: Ein Beet nur einmal zählen.\nWhat the reviewer said overall: Die Summe ist falsch.');
    expect(text).toContain('Never skip, delete or weaken a test only to make it pass.');
    expect(text).toContain('Run "npm run test" before you finish.');
    const both = f.start({ rework: [{ ...failed, about: 'missing', command: null }, { about: 'design', command: null, reason: 'Eng.', points: [{ place: null, text: 'Mehr Abstand.' }] }] });
    expect(both.text).toContain('What the tests do not cover:\n1. src/beds.ts: Ein Beet nur einmal zählen.\nWhat the reviewer said overall: Die Summe ist falsch.\nThe design:\n1. Mehr Abstand.');
    expect(both.text).not.toContain('Run "');
    expect(both.parts.find(part => part.id === 'rework')).toMatchObject({ count: 2 });
  });

  it('hands over what the manager found missing', () => {
    const f = fixture(), found = { about: 'manager' as const, command: null, reason: 'Der Zähler fehlt noch.', points: [{ place: null, text: 'Die Seite zeigt die Zahl der Beete.' }] };
    const { text } = f.start({ rework: [found] });
    expect(text).toContain('What the task asks for and the result does not show:\n1. Die Seite zeigt die Zahl der Beete.\nWhat the reviewer said overall: Der Zähler fehlt noch.');
    expect(text).not.toMatch(/npm run|a test/);
    expect(f.start({ rework: [{ ...found, command: 'npm run test' }] }).text).toContain('Run "npm run test" before you finish.');
  });

  it('hands a step the words of the review that did not release it, line by line', () => {
    const f = fixture(), reason = '**Nicht bestanden.**\n\n- Die zweite Meldung zählt noch.\n- Der Test dazu fehlt.';
    const { text, parts } = f.start({ stage: { name: 'Bauen', number: 1, total: 2, instruction: 'Zuerst die Tests.' }, rework: [{ about: 'review', command: null, reason, points: [] }] });
    expect(text).toContain(`the independent review did not release the result. It only read the committed changes, the files around them and your handoff, and said this. Work on these points and change nothing else unless the task asks for it. Where a point is mistaken or asks for a fact that no code shows, leave the code as it is and answer the point with your source under Checked in your handoff. The next review reads it:\n<review>\n${reason}\n</review>\n`);
    expect(text).toContain('Never skip, delete or weaken a test only to make it pass.');
    expect(text).toContain('Current stage: Bauen (step 1 of 2)');
    expect(text).toContain('Zuerst die Tests.');
    expect(text).toContain(`make ${DONE_MARKER} the exact final line`);
    // The whole stage once more would say the opposite.
    expect(text).not.toContain('Complete the work appropriate to this stage');
    expect(text).not.toContain('The task itself is finished');
    expect(parts.find(part => part.id === 'rework')).not.toHaveProperty('count');
  });

  it('lets an independent review know the criteria, rules and answers, but no plans or notes of others', () => {
    const f = fixture();
    f.store.updateCard({ id: f.card.id, planningArea: 'Übersicht', nextStep: 'Beet 4 prüfen' });
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Der Erntetag steht an jedem Beet.' });
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'file', target: 'plan.md' });
    f.question('Auch im Winter?', 'Nein.', '2026-12-20T10:00:00.000Z');
    const checkout = f.worktree();
    f.rule('Datumsangaben immer über die Sprachdatei.');
    const { text, parts } = f.start({ checkout, review: { stage: 'Prüfen', targetHead: 'a'.repeat(40), sourceHead: 'b'.repeat(40), diff: 'diff --git a/x b/x' } });
    expect(parts.map((part) => part.id)).toEqual(['title', 'description', 'criteria', 'answers', 'rules', 'review']);
    expect(text).toMatch(/^Independently review the complete committed Git evidence below\. Do not call tools/);
    // The evidence comes last and the frame is English. A German card still wants a German answer.
    expect(text).toContain('Write it in the language of the task.');
    expect(text).toContain('Judge each point from the evidence');
    expect(text).toContain('leave it open for them. That alone is no reason to hold the work back.');
    expect(text).toContain('<review-evidence>\ndiff --git a/x b/x\n</review-evidence>');
    expect(text).not.toContain('Check each point yourself');
    expect(text.trimEnd().endsWith('Otherwise explain the issue and leave both lines out without mentioning them.')).toBe(true);
    expect(text).toContain(REVIEW_PASS_MARKER);
  });

  it('shows a review what the change builds on, why the last one held it back and what the agent answers', () => {
    const f = fixture(), checkout = f.worktree();
    const run = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
    recordAgentHandoff(f.store, run.id, { new: 'Der Himmel ist fertig.', checked: 'StartDistance steht in der amtlichen Referenz, Schreiben ist erlaubt.' });
    f.store.finishSession(run.id, 'exited', 0);
    const review = { stage: 'Prüfen', targetHead: 'a'.repeat(40), sourceHead: 'b'.repeat(40), diff: 'diff --git a/x b/x' };
    const { text, parts } = f.start({ checkout, review: { ...review, around: '===== y (not changed)\nreturn 1', earlier: 'StartDistance ist nicht belegt.' } });
    expect(text).toContain('<project-files>\n===== y (not changed)\nreturn 1\n</project-files>');
    expect(text).toContain('is no fault by itself');
    expect(text).toContain('<earlier-review>\nStartDistance ist nicht belegt.\n</earlier-review>');
    expect(text).toMatch(/<agent-report>\nEarlier run on this card\. Unverified report of an agent[^<]*\n- Checked, according to the agent: StartDistance steht in der amtlichen Referenz, Schreiben ist erlaubt\.[^<]*<\/agent-report>/);
    expect(parts.map(part => part.id)).not.toContain('previous');
    expect(text.trimEnd().endsWith('leave both lines out without mentioning them.')).toBe(true);
    // The first look is not coloured by what the agent says about its own work.
    expect(f.start({ checkout, review }).text).not.toMatch(/<project-files>|<earlier-review>|<agent-report>|StartDistance/);
  });

  it('does not take the folder home of a project for somebody’s private folder', () => {
    const f = fixture(), checkout = f.worktree();
    // No written path of a home folder in the source: the check before every upload would stop at it.
    const home = (text: string) => text.replaceAll('HOME', 'home');
    const diff = (line: string) => home(`diff --git a/HOME/seiten/start.html b/HOME/seiten/start.html\nindex 1..2 100644\n--- a/HOME/seiten/start.html\n+++ b/HOME/seiten/start.html\n@@ -1 +1 @@\n-<p>Alt</p>\n+${line}\n`);
    const review = (line: string) => f.start({ checkout, review: { stage: 'Prüfen', targetHead: 'a', sourceHead: 'b', diff: diff(line) } }).text;
    expect(review('<p>Neu</p>')).toContain(home('+++ b/HOME/seiten/start.html\n'));
    expect(() => review('<p>/HOME/anna/geheim/</p>')).toThrow('privater Benutzerpfad');
  });
});

describe('room and credentials', () => {
  it('shortens in a fixed order and tells the agent what is missing', () => {
    const f = fixture();
    const checkout = f.worktree();
    for (let index = 1; index <= 8; index++) f.rule(`Regel ${index} ${'r'.repeat(150)}`);
    for (let index = 1; index <= 14; index++) {
      writeFileSync(join(f.repo, `file-${index}-${'n'.repeat(60)}.md`), 'x');
      addCardContextReference(f.store, { cardId: f.card.id, kind: 'file', target: `file-${index}-${'n'.repeat(60)}.md` });
    }
    createWhiteboardNode(f.store, { projectId: f.project.id, title: 'Skizze', description: 's'.repeat(300), x: 0, y: 0, reference: { kind: 'card', cardId: f.card.id } });
    const request = { checkout };
    const room = START_TEXT_LIMIT - f.start(request).text.length;
    const shown = (own: number) => {
      const result = f.start({ ...request, ownTask: 'o'.repeat(own) });
      expect(result.text.length).toBeLessThanOrEqual(START_TEXT_LIMIT);
      expect(result.surplus).toBe(0);
      const count = (id: string) => result.parts.find((part) => part.id === id)?.count ?? 0;
      return { result, counts: [count('whiteboard'), count('rules'), count('references'), count('findings')] };
    };
    expect(shown(room - 200).counts).toEqual([1, 8, 14, 8]);
    const first = shown(room + 100);
    expect(first.counts).toEqual([0, 8, 14, 8]);
    expect(first.result.text).toContain('Left out because this task was too long: Whiteboard notes.');
    expect(first.result.left).toContainEqual({ id: 'whiteboard', reason: 'size' });
    expect(shown(room + 450).counts).toEqual([0, 8, 10, 8]);
    const last = shown(room + 1100);
    expect(last.counts).toEqual([0, 8, 10, 5]);
    expect(last.result.text).toContain('(3 more are not listed here.)');
    expect(last.result.left.map(part => part.id)).not.toContain('rules');
  });

  it('never shortens the task itself and counts what is too much', () => {
    const f = fixture('d'.repeat(30_000));
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Der Erntetag steht an jedem Beet.' });
    f.store.updateCard({ id: f.card.id, planningArea: 'Übersicht' });
    const { text, surplus, parts } = f.start();
    expect(text).toContain('d'.repeat(30_000));
    expect(text).toContain('Der Erntetag steht an jedem Beet.');
    expect(parts.map((part) => part.id)).toEqual(['title', 'description', 'criteria']);
    expect(surplus).toBe(text.length - START_TEXT_LIMIT);
    expect(surplus).toBeGreaterThan(0);
  });

  it('counts a quotation mark twice, as Windows does', () => {
    const f = fixture();
    const checkout = f.worktree();
    for (let index = 1; index <= 8; index++) f.rule(`Regel ${index} ${'r'.repeat(150)}`);
    const room = START_TEXT_LIMIT - f.start({ checkout }).text.length;
    const plain = f.start({ checkout, ownTask: 'o'.repeat(room - 200) });
    expect(plain.parts.find((part) => part.id === 'rules')?.count).toBe(8);
    const quotes = f.start({ checkout, ownTask: '"'.repeat(room - 200) });
    expect(quotes.parts.map((part) => part.id)).toContain('rules');
    expect(quotes.characters).toBe(quotes.text.length);
    expect(quotes.surplus).toBeGreaterThan(START_TEXT_LIMIT / 2);
    // Half as many fit, with everything else still in place.
    expect(f.start({ checkout, ownTask: '"'.repeat(room / 2 - 200) }).surplus).toBe(0);
  });

  it('drops only an optional part with credentials and stops for the task itself', () => {
    const f = fixture();
    const checkout = f.worktree();
    f.comment(`Nimm ${secret}.`);
    f.question('Auch im Winter?', 'Nein.', '2026-12-20T10:00:00.000Z');
    const { text, left } = f.start({ checkout });
    expect(text).not.toContain(secret);
    expect(text).toContain('Auch im Winter? Nein.');
    expect(left).toEqual([{ id: 'findings', reason: 'sensitive' }]);
    createCardCriterion(f.store, { cardId: f.card.id, text: `Der Schlüssel ${secret} geht.` });
    expect(() => f.start({ checkout })).toThrow('Modellübergabe gesperrt: Abnahmekriterien, Zeile 1');
    expect(() => fixture(`Eins\n${secret}`).start()).toThrow('Kartenbeschreibung, Zeile 2');
    expect(() => fixture().start({ ownTask: `Eins\n${secret}` })).toThrow('Agentenauftrag, Zeile 2');
  });

  it('leaves out what the person deselected, but nothing that belongs to the task', () => {
    const f = fixture();
    f.store.updateCard({ id: f.card.id, planningArea: 'Übersicht' });
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Der Erntetag steht an jedem Beet.' });
    addCardContextReference(f.store, { cardId: f.card.id, kind: 'file', target: 'plan.md' });
    const { text, left } = f.start({}, ['references', 'area']);
    expect(text).not.toMatch(/plan\.md|Übersicht/);
    expect(left).toEqual([{ id: 'area', reason: 'chosen' }, { id: 'references', reason: 'chosen' }]);
    expect(() => f.start({}, ['criteria' as never])).toThrow('Diesen Teil des Auftrags kann man nicht weglassen.');
  });
});
