import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { agentQuestionDecisionCount, agentQuestions, answerAgentQuestions, holdAnswers, recordAgentQuestion, requireConfirmedAnswers, waitingQuestionCards } from '../../src/main/agent-questions';
import { recordSessionLaunch, recordSessionStartPackage } from '../../src/main/session-evidence';
import { suggestAgentQuestionGroups } from '../../src/shared/agent-question-suggestions';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { conversationMessage, recordTold } from '../../src/main/claude-conversation';
import { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '')) throw error;
    }
  }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-agent-questions-')); roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const agentId = store.agents().find(profile => profile.kind === 'codex')!.id;
  const cards = ['Frontend', 'Backend', 'Unrelated'].map((title) => store.createCard({ projectId: project.id, columnId, title }));
  const runs = cards.map((card) => {
    const run = store.createSession({ cardId: card.id, agentId });
    const revision = (store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?').get(card.id) as { revision: number }).revision;
    store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) VALUES (?, ?, ?)').run(run.id, card.id, revision);
    return run;
  });
  const questions = runs.map((run, index) => recordAgentQuestion(store, { sessionId: run.id, requestId: randomUUID(), question: `Can card ${index + 1} edit archived projects?` }));
  return { root, file, store, project, cards, runs, questions };
}

function answerInput(fixture: ReturnType<typeof fixture>, ids = [0, 1]) {
  return { projectId: fixture.project.id, questionIds: ids.map((index) => fixture.questions[index]!.id),
    expectedRevisions: Object.fromEntries(ids.map((index) => [fixture.questions[index]!.id, fixture.questions[index]!.cardRevision])),
    answer: 'Archived projects are read-only.' };
}

function oneShot(store: StudioStore, sessionId: string) {
  recordSessionLaunch(store, { sessionId, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot',
    configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'argv',
    git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
}

function addQuestionHistory(f: ReturnType<typeof fixture>) {
  const insert = f.store.db.prepare(`INSERT INTO agent_questions
    (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < 101; index++) {
    insert.run(randomUUID(), f.project.id, f.cards[0]!.id, f.runs[0]!.id, randomUUID(),
      f.questions[0]!.cardRevision, `Old question ${index}`, '2030-01-01T00:00:00.000Z');
  }
}

describe('shared agent questions', () => {
  it('corrects one waiting copy of a shared answer without contacting either agent or restarting a step', () => {
    const f = fixture(), send = vi.fn(), goOn = vi.fn();
    const shared = answerInput(f), changed = 'Show an archive badge.';
    try {
      for (const run of f.runs.slice(0, 2)) oneShot(f.store, run.id);
      const [a, b] = answerAgentQuestions(f.store, shared, send, goOn);
      expect(a!.delivery).toBe('prepared');
      expect(b).toMatchObject({ delivery: 'prepared', answerId: a!.answerId });
      const edit = { ...answerInput(f, [0]), expectedAnswerId: a!.answerId!, answer: changed };
      expect(() => answerAgentQuestions(f.store, edit, send, goOn)).toThrow();
      for (const run of f.runs.slice(0, 2)) f.store.finishSession(run.id, 'stopped', null);
      const path = join(f.root, 'outside'); mkdirSync(path);
      const other = f.store.createProject({ name: 'Outside', path });
      expect(() => answerAgentQuestions(f.store, { ...edit, projectId: other.id }, send, goOn)).toThrow();
      const [revised] = answerAgentQuestions(f.store, edit, send, goOn);
      expect(revised).toMatchObject({ id: a!.id, delivery: 'prepared', answer: changed, answerId: expect.any(String) });
      expect(revised!.answerId).not.toBe(a!.answerId);
      expect(() => answerAgentQuestions(f.store, { ...edit, answer: 'Stale edit' }, send, goOn)).toThrow();
      expect(send).not.toHaveBeenCalled();
      expect(goOn).not.toHaveBeenCalled();
      f.store.close();
      f.store = new StudioStore(f.file);
      const saved = agentQuestions(f.store, f.project.id);
      expect(saved.find(q => q.id === a!.id)).toMatchObject({ answerId: revised!.answerId, answer: changed, delivery: 'prepared' });
      expect(saved.find(q => q.id === b!.id)).toMatchObject({ answerId: b!.answerId, answer: shared.answer, delivery: 'prepared' });
    } finally { f.store.close(); }
  });

  it('migrates ambiguous old receipts once and never silently replays the answer', () => {
    const f = fixture(), input = answerInput(f, [0]);
    try {
      const first = f.runs[0]!;
      oneShot(f.store, first.id);
      const [prepared] = answerAgentQuestions(f.store, input, vi.fn());
      f.store.finishSession(first.id, 'stopped', null);
      const next = f.store.createSession({ cardId: first.cardId, agentId: first.agentId });
      oneShot(f.store, next.id);
      recordSessionStartPackage(f.store, next.id, { characters: 400, parts: [{ id: 'answers', characters: 400, count: 5 }],
        left: [{ id: 'answers', reason: 'size', count: 3 }] });
      f.store.finishSession(next.id, 'exited', 0);
      f.store.db.exec(`ALTER TABLE agent_questions DROP COLUMN delivery_block;
        ALTER TABLE agent_question_answers DROP COLUMN standalone;
        ALTER TABLE session_start_packages DROP COLUMN question_ids_json`);
      const restart = () => { f.store.close(); f.store = new StudioStore(f.file); };
      const prompt = () => composeStart(cardStartParts(f.store, { cardId: first.cardId, checkout: { path: f.root, ownFolder: false } })).text;
      restart();
      expect(() => requireConfirmedAnswers(f.store.db, first.cardId)).toThrow('Zustellung unklar');
      expect(agentQuestions(f.store, f.project.id).find(q => q.id === prepared!.id)).toMatchObject({ delivery: 'prepared', blocked: 'unverified' });
      expect(prompt()).not.toContain(input.answer);
      answerAgentQuestions(f.store, { ...input, expectedAnswerId: prepared!.answerId! }, vi.fn());
      restart();
      expect(() => requireConfirmedAnswers(f.store.db, first.cardId)).not.toThrow();
      expect(prompt()).toContain(input.answer);
    } finally { f.store.close(); }
  });

  it('only revises for the work a person saw, including after sorting, and never during an active round', () => {
    const f = fixture(), input = answerInput(f, [0]), first = f.runs[0]!;
    try {
      oneShot(f.store, first.id);
      const [prepared] = answerAgentQuestions(f.store, input, vi.fn());
      f.store.finishSession(first.id, 'stopped', null);
      const edit = { ...input, expectedAnswerId: prepared!.answerId!, answer: 'Allow viewing old notes.' };
      const save = () => answerAgentQuestions(f.store, edit, vi.fn());
      f.store.updateCard({ id: first.cardId, description: 'Handle reopened projects too.' });
      expect(save).toThrow('nicht mehr ändern');
      const current = agentQuestions(f.store, f.project.id).find(q => q.id === prepared!.id)!;
      expect(current.cardChanged).toBe(true);
      edit.expectedRevisions[current.id] = current.currentRevision;
      f.store.updateCard({ id: first.cardId, priority: 'high' });
      const sorted = agentQuestions(f.store, f.project.id).find(q => q.id === current.id)!;
      expect(sorted.workRevision).toBe(current.currentRevision);
      expect(sorted.currentRevision).toBeGreaterThan(current.currentRevision);
      f.store.db.prepare("INSERT INTO workflow_rounds(id,project_id,run_id,started_at,limits_json) VALUES('round',?,'run',?,'{}')")
        .run(f.project.id, new Date().toISOString());
      expect(save).toThrow('Arbeitsrunde');
      f.store.db.prepare("UPDATE workflow_rounds SET ended_at = ? WHERE id = 'round'").run(new Date().toISOString());
      expect(save()[0]).toMatchObject({ answer: edit.answer, delivery: 'prepared' });
    } finally { f.store.close(); }
  });

  it('can pass on the answer alone when the original question itself cannot be shared', () => {
    const f = fixture(), input = answerInput(f, [0]), secret = 'ghp_' + 'a'.repeat(25);
    try {
      const first = f.runs[0]!;
      oneShot(f.store, first.id);
      f.store.db.prepare('UPDATE agent_questions SET question = ? WHERE id = ?').run('Use ' + secret + '?', input.questionIds[0]);
      const [prepared] = answerAgentQuestions(f.store, input, vi.fn());
      f.store.finishSession(first.id, 'stopped', null);
      const prompt = () => composeStart(cardStartParts(f.store, { cardId: first.cardId, checkout: { path: f.root, ownFolder: false } }));
      expect(prompt().left).toContainEqual({ id: 'answers', reason: 'sensitive' });
      const edit = { ...input, expectedAnswerId: prepared!.answerId!, standalone: true };
      expect(() => answerAgentQuestions(f.store, { ...edit, answer: secret }, vi.fn())).toThrow('vertrauliche');
      const [saved] = answerAgentQuestions(f.store, edit, vi.fn());
      expect(saved).toMatchObject({ standalone: true, delivery: 'prepared', question: 'Use ' + secret + '?' });
      expect(prompt().text).toContain(input.answer);
      expect(prompt().text).not.toContain(secret);
    } finally { f.store.close(); }
  });

  it('keeps new full replies when an older excerpt was private, even with an unchanged chat draft', () => {
    const f = fixture(), cardId = f.cards[0]!.id, first = f.runs[0]!;
    try {
      const secret = 'ghp_' + 'b'.repeat(25);
      f.store.db.prepare('UPDATE agent_questions SET question = ? WHERE id = ?').run('Use ' + secret + '?', f.questions[0]!.id);
      answerAgentQuestions(f.store, answerInput(f, [0]), vi.fn());
      const q = recordAgentQuestion(f.store, { sessionId: first.id, requestId: randomUUID(), question: 'Choose a colour?' });
      oneShot(f.store, first.id);
      const input = { projectId: f.project.id, questionIds: [q.id], expectedRevisions: { [q.id]: q.cardRevision }, answer: 'Use lime green.' };
      answerAgentQuestions(f.store, input, vi.fn());
      const thread = randomUUID();
      f.store.linkCodexThread(first.id, thread);
      f.store.finishSession(first.id, 'stopped', null);
      const drafts = cardStartParts(f.store, { cardId, checkout: { path: f.root, ownFolder: false } });
      const packet = composeStart(drafts);
      expect(packet.left).toContainEqual({ id: 'answers', reason: 'sensitive', count: 1 });
      expect(packet.text).toContain(input.answer);
      expect(packet.text).not.toContain(secret);
      // A stamp of an earlier omitted draft is no evidence of delivery.
      const skipped = composeStart(drafts, ['answers']);
      recordSessionStartPackage(f.store, first.id, skipped);
      recordTold(f.store, first.id, cardId, drafts, skipped.parts, skipped.left);
      const follow = conversationMessage(f.store, { cardId, conversation: thread, drafts, message: 'Continue.' });
      expect(follow?.text).toContain(input.answer);
      expect(follow?.text).not.toContain(secret);
    } finally { f.store.close(); }
  });

  it('does not count the arguments of a program that disappeared before spawn as a delivery', async () => {
    const f = fixture(), first = f.runs[0]!, input = answerInput(f, [0]);
    const runner = new SessionRunner(f.store, () => {}, () => {});
    const launcher = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: join(f.root, 'missing-agent'), prefixArgs: [] });
    try {
      oneShot(f.store, first.id);
      const [prepared] = answerAgentQuestions(f.store, input, vi.fn());
      for (const run of f.runs) f.store.finishSession(run.id, 'stopped', null);
      const run = runner.start({ cardId: first.cardId, agentId: first.agentId, mode: 'one-shot' });
      await vi.waitFor(() => expect(f.store.session(run.id).state).not.toBe('running'));
      expect(f.store.db.prepare('SELECT prompt_delivery FROM session_run_evidence WHERE session_id=?').pluck().get(run.id)).toBe('unknown');
      expect(agentQuestions(f.store, f.project.id).find(q => q.id === prepared!.id)).toMatchObject({ delivery: 'prepared', canRevise: true });
    } finally { launcher.mockRestore(); runner.dispose(); f.store.close(); }
  });

  it('will not spend a short terminal continuation without the saved answer', () => {
    const f = fixture();
    const runner = new SessionRunner(f.store, () => {}, () => {});
    const launcher = vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue(null);
    try {
      const first = f.runs[0]!, codex = f.store.agents().find(item => item.kind === 'codex')!;
      f.store.db.prepare('UPDATE sessions SET agent_id = ? WHERE id = ?').run(codex.id, first.id);
      f.store.linkCodexThread(first.id, randomUUID());
      const [failed] = answerAgentQuestions(f.store, answerInput(f, [0]), () => { throw new Error('Uncertain delivery'); });
      f.store.finishSession(first.id, 'stopped', null);
      expect(() => runner.resumeCodex({ sessionId: first.id, continueTurn: true })).toThrow('Zustellung unklar');
      answerAgentQuestions(f.store, { ...answerInput(f, [0]), expectedAnswerId: failed!.answerId! }, vi.fn());
      expect(() => runner.resumeCodex({ sessionId: first.id, continueTurn: true })).toThrow('kennt deine Antworten noch nicht');
      expect(f.store.latestSession(first.cardId)?.id).toBe(first.id);
    } finally { launcher.mockRestore(); runner.dispose(); f.store.close(); }
  });

  it('refuses an edit once another run received that exact answer', () => {
    const f = fixture(), input = answerInput(f, [0]);
    try {
      const first = f.runs[0]!;
      oneShot(f.store, first.id);
      const [prepared] = answerAgentQuestions(f.store, input, vi.fn());
      const answerId = prepared!.answerId!;
      f.store.finishSession(first.id, 'stopped', null);
      const next = f.store.createSession({ cardId: first.cardId, agentId: first.agentId });
      oneShot(f.store, next.id);
      recordSessionStartPackage(f.store, next.id, { characters: 100, parts: [{ id: 'answers', characters: 100, count: 1 }], left: [] },
        [{ id: prepared!.id, answerId }]);
      f.store.finishSession(next.id, 'exited', 0);
      expect(() => answerAgentQuestions(f.store, { ...input, expectedAnswerId: answerId, answer: 'Late edit' }, vi.fn())).toThrow();
      expect(agentQuestions(f.store, f.project.id).find(q => q.id === prepared!.id)).toMatchObject({
        delivery: 'delivered', receivedLater: true, answerId, answer: input.answer,
      });
    } finally { f.store.close(); }
  });

  it.each(['size', 'unverified'] as const)('counts a lone %s block until it is resolved', reason => {
    const f = fixture(), input = answerInput(f, [0]), first = f.runs[0]!;
    try {
      oneShot(f.store, first.id);
      const [saved] = answerAgentQuestions(f.store, input, vi.fn());
      for (const run of f.runs) f.store.finishSession(run.id, 'stopped', null);
      const count = () => agentQuestionDecisionCount(f.store, f.project.id);
      expect(count()).toBe(0);
      const pending = { id: saved!.id, answerId: saved!.answerId! };
      expect(() => holdAnswers(f.store.db, first.cardId, [pending], reason)).toThrow();
      expect(count()).toBe(1);
      expect(waitingQuestionCards(f.store, f.project.id)).toEqual([first.cardId]);
      expect(agentQuestions(f.store, f.project.id).filter(q => q.blocked)).toHaveLength(1);
      answerAgentQuestions(f.store, { ...input, expectedAnswerId: pending.answerId, answer: 'Allow viewing.' }, vi.fn());
      expect(count()).toBe(0);
      expect(waitingQuestionCards(f.store, f.project.id)).toEqual([]);
    } finally { f.store.close(); }
  });

  it('holds a possible terminal write through a crash and an upgrade, until the person confirms it', () => {
    const f = fixture(), first = f.runs[0]!, input = answerInput(f, [0]);
    try {
      recordSessionLaunch(f.store, { sessionId: first.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'interactive',
        configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: [], promptDelivery: 'argv',
        git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
      const block = () => f.store.db.prepare('SELECT delivery_block FROM agent_questions WHERE id=?').pluck().get(input.questionIds[0]);
      let duringWrite: unknown;
      const [sent] = answerAgentQuestions(f.store, input, () => { duringWrite = block(); });
      expect(duringWrite).toBe('unverified');
      expect(block()).toBeNull();
      f.store.finishSession(first.id, 'stopped', null);
      // Restore the state an older app would leave behind if interrupted just after the terminal write.
      f.store.db.prepare("UPDATE agent_questions SET delivery='prepared', delivered_at=NULL WHERE id=?").run(sent!.id);
      f.store.db.exec('ALTER TABLE agent_questions DROP COLUMN delivery_block');
      f.store.close();
      f.store = new StudioStore(f.file);
      expect(block()).toBe('unverified');
      expect(() => requireConfirmedAnswers(f.store.db, first.cardId)).toThrow('Zustellung unklar');
      answerAgentQuestions(f.store, { ...input, expectedAnswerId: sent!.answerId! }, vi.fn());
      expect(block()).toBeNull();
    } finally { f.store.close(); }
  });

  it('keeps a blocked answer editable ahead of a full page of stale questions', () => {
    const f = fixture();
    try {
      const run = f.runs[0]!;
      oneShot(f.store, run.id);
      const [answer] = answerAgentQuestions(f.store, answerInput(f, [0]), vi.fn());
      f.store.finishSession(run.id, 'stopped', null);
      addQuestionHistory(f);
      const pending = { id: answer!.id, answerId: answer!.answerId! };
      expect(() => holdAnswers(f.store.db, run.cardId, [pending], 'size')).toThrow();
      const saved = agentQuestions(f.store, f.project.id);
      expect(saved).toHaveLength(100);
      expect(saved.find(q => q.id === pending.id)).toMatchObject({ ...pending, canRevise: true, blocked: 'size' });
      const [revised] = answerAgentQuestions(f.store, { ...answerInput(f, [0]), expectedAnswerId: pending.answerId, answer: 'Read only.' }, vi.fn());
      expect(revised!.blocked).toBeUndefined();
    } finally { f.store.close(); }
  });

  it('keeps answerable questions visible ahead of more than one page of stale history', () => {
    const f = fixture();
    try {
      f.store.updateCard({ id: f.cards[0]!.id, description: 'Changed after the first question' });
      addQuestionHistory(f);
      const visible = agentQuestions(f.store, f.project.id);
      expect(visible).toHaveLength(100);
      expect(visible.slice(0, 2).map((item) => item.id)).toEqual(expect.arrayContaining([f.questions[1]!.id, f.questions[2]!.id]));
      expect(visible.slice(0, 2).every((item) => item.receivable)).toBe(true);
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(2);
    } finally { f.store.close(); }
  });

  it('counts only currently answerable questions for the decision indicator', () => {
    const f = fixture();
    try {
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(3);
      answerAgentQuestions(f.store, answerInput(f, [0]), () => undefined);
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(2);
      f.store.updateCard({ id: f.cards[1]!.id, description: 'New scope' });
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(1);
      f.store.finishSession(f.runs[2]!.id, 'stopped', null);
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(0);
      expect(() => agentQuestionDecisionCount(f.store, 'other-project')).toThrow();
    } finally { f.store.close(); }
  });
  it('answers one exact live question without touching other cards and never resends it on retry', () => {
    const f = fixture();
    const sent: Array<{ sessionId: string; text: string }> = [];
    try {
      const input = answerInput(f, [0]);
      const [result] = answerAgentQuestions(f.store, input, (sessionId, text) => sent.push({ sessionId, text }));
      expect(result).toMatchObject({ sessionId: f.runs[0]!.id, delivery: 'delivered', answer: input.answer });
      expect(sent).toHaveLength(1);
      expect(sent[0]!.text).toContain(f.questions[0]!.question);
      expect(agentQuestions(f.store, f.project.id).filter((row) => row.answerId === null)).toHaveLength(2);
      expect(() => answerAgentQuestions(f.store, input, () => sent.push({ sessionId: 'unexpected', text: '' }))).toThrow('already answered');
      expect(sent).toHaveLength(1);
    } finally { f.store.close(); }
    const reopened = new StudioStore(f.file);
    try {
      expect(agentQuestions(reopened, f.project.id).find((row) => row.id === f.questions[0]!.id)).toMatchObject({
        answerSource: 'user', delivery: 'delivered', answer: 'Archived projects are read-only.',
      });
    } finally { reopened.close(); }
  });

  it('rejects a single question after its card changes or session ends', () => {
    const f = fixture();
    try {
      f.store.updateCard({ id: f.cards[0]!.id, description: 'New direction' });
      expect(() => answerAgentQuestions(f.store, answerInput(f, [0]), () => undefined)).toThrow('changed');
      expect(agentQuestions(f.store, f.project.id).find((row) => row.id === f.questions[0]!.id)?.answerId).toBeNull();
      f.store.finishSession(f.runs[1]!.id, 'stopped', null);
      expect(() => answerAgentQuestions(f.store, answerInput(f, [1]), () => undefined)).toThrow('no longer running');
      expect(agentQuestions(f.store, f.project.id).find((row) => row.id === f.questions[1]!.id)?.answerId).toBeNull();
    } finally { f.store.close(); }
  });

  it('still takes the answer, and more questions, while somebody only sorts the card', () => {
    const f = fixture(), cardId = f.cards[0]!.id, sessionId = f.runs[0]!.id, sent: string[] = [];
    const ask = () => recordAgentQuestion(f.store, { sessionId, requestId: randomUUID(), question: 'May members read them?' });
    const saved = (id: string) => agentQuestions(f.store, f.project.id).find((row) => row.id === id);
    try {
      f.store.updateCard({ id: cardId, labels: ['later'], priority: 'high', planningArea: 'Backend' });
      const { id, cardRevision } = f.questions[0]!;
      expect(saved(id)).toMatchObject({ receivable: true, cardRevision, currentRevision: cardRevision + 1, cardChanged: false });
      expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(3);
      const next = ask();
      expect(next).toMatchObject({ receivable: true });
      f.store.updateCard({ id: cardId, labels: [] });
      answerAgentQuestions(f.store, answerInput(f, [0]), (to) => sent.push(to));
      expect(sent).toEqual([sessionId]);
      expect(saved(id)).toMatchObject({ delivery: 'delivered' });
      // What the card asks for is another matter, also when it was sorted before.
      f.store.updateCard({ id: cardId, description: 'New direction' });
      expect(saved(next.id)).toMatchObject({ receivable: false, cardChanged: true });
      expect(ask).toThrow('changed after this session started');
      expect(() => answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [next.id], expectedRevisions: { [next.id]: next.cardRevision },
        answer: 'Yes.' }, (to) => sent.push(to))).toThrow('changed since the question was asked');
      expect(sent).toHaveLength(1);
    } finally { f.store.close(); }
  });

  it('suggests two currently receivable questions without writing an answer, then drops a stale card', () => {
    const f = fixture();
    try {
      const a = recordAgentQuestion(f.store, { sessionId: f.runs[0]!.id, requestId: randomUUID(), question: 'Can members edit archived projects?' });
      const b = recordAgentQuestion(f.store, { sessionId: f.runs[1]!.id, requestId: randomUUID(), question: 'Are members allowed to edit archived projects?' });
      const initial = agentQuestions(f.store, f.project.id);
      expect(initial.find((item) => item.id === a.id)?.receivable).toBe(true);
      expect(initial.find((item) => item.id === b.id)?.receivable).toBe(true);
      expect(suggestAgentQuestionGroups(initial)[0]?.questionIds).toHaveLength(2);
      expect(suggestAgentQuestionGroups(initial)[0]?.questionIds).toEqual(expect.arrayContaining([a.id, b.id]));
      expect(initial.every((item) => item.answerId === null && item.delivery === 'open')).toBe(true);
      f.store.updateCard({ id: f.cards[1]!.id, description: 'Revised scope' });
      const changed = agentQuestions(f.store, f.project.id);
      expect(changed.find((item) => item.id === b.id)?.receivable).toBe(false);
      expect(suggestAgentQuestionGroups(changed)).toEqual([]);
    } finally { f.store.close(); }
  });
  it('answers two exact live sessions once, leaves a third untouched and retains source after restart', () => {
    const f = fixture();
    const sent: Array<{ sessionId: string; text: string }> = [];
    const result = answerAgentQuestions(f.store, answerInput(f), (sessionId, text) => sent.push({ sessionId, text }));
    expect(result.map((row) => row.delivery)).toEqual(['delivered', 'delivered']);
    expect(result[0]!.answerId).toBe(result[1]!.answerId);
    expect(sent.map((item) => item.sessionId)).toEqual([f.runs[0]!.id, f.runs[1]!.id]);
    expect(sent[0]!.text).toContain(f.questions[0]!.question);
    expect(sent[1]!.text).toContain('Archived projects are read-only.');
    expect(agentQuestions(f.store, f.project.id).find((row) => row.id === f.questions[2]!.id)).toMatchObject({ answer: null, delivery: 'open' });
    expect(() => answerAgentQuestions(f.store, answerInput(f), () => undefined)).toThrow('already answered');
    f.store.close();
    const reopened = new StudioStore(f.file);
    try {
      const saved = agentQuestions(reopened, f.project.id);
      expect(saved.find((row) => row.id === f.questions[0]!.id)).toMatchObject({ cardTitle: 'Frontend', sessionId: f.runs[0]!.id,
        question: f.questions[0]!.question, answer: 'Archived projects are read-only.', answerSource: 'user', delivery: 'delivered' });
      expect(saved.find((row) => row.id === f.questions[2]!.id)?.answer).toBeNull();
    } finally { reopened.close(); }
  });

  it('rejects an ended session or changed card before preparing any answer', () => {
    const f = fixture();
    try {
      f.store.finishSession(f.runs[1]!.id, 'stopped', null);
      expect(() => answerAgentQuestions(f.store, answerInput(f), () => undefined)).toThrow('no longer running');
      expect(agentQuestions(f.store, f.project.id).every((row) => row.answerId === null)).toBe(true);
      const next = f.store.createSession({ cardId: f.cards[1]!.id, agentId: f.runs[1]!.agentId });
      expect(next.id).not.toBe(f.runs[1]!.id);
      expect(() => answerAgentQuestions(f.store, answerInput(f), () => undefined)).toThrow('no longer running');
      f.store.updateCard({ id: f.cards[0]!.id, description: 'Changed requirement' });
      expect(() => recordAgentQuestion(f.store, { sessionId: f.runs[0]!.id, requestId: randomUUID(), question: 'New question?' })).toThrow('changed');
    } finally { f.store.close(); }
  });

  it('rejects duplicate, same-card and cross-project recipient sets', () => {
    const f = fixture();
    try {
      const firstId = f.questions[0]!.id;
      expect(() => answerAgentQuestions(f.store, { ...answerInput(f), questionIds: [firstId, firstId] }, () => undefined)).toThrow('Invalid shared answer');
      const another = recordAgentQuestion(f.store, { sessionId: f.runs[0]!.id, requestId: randomUUID(), question: 'Second question on the same card?' });
      expect(() => answerAgentQuestions(f.store, { ...answerInput(f), questionIds: [firstId, another.id],
        expectedRevisions: { [firstId]: f.questions[0]!.cardRevision, [another.id]: another.cardRevision } }, () => undefined)).toThrow('different cards');
      const outsidePath = join(f.root, 'other'); mkdirSync(outsidePath);
      const outside = f.store.createProject({ name: 'Other project', path: outsidePath });
      const outsideCard = f.store.createCard({ projectId: outside.id, columnId: f.store.snapshot(outside.id).columns[0]!.id, title: 'Outside' });
      const outsideRun = f.store.createSession({ cardId: outsideCard.id, agentId: f.runs[0]!.agentId });
      f.store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) VALUES (?, ?, 0)').run(outsideRun.id, outsideCard.id);
      const other = recordAgentQuestion(f.store, { sessionId: outsideRun.id, requestId: randomUUID(), question: 'Other project question?' });
      expect(() => answerAgentQuestions(f.store, { ...answerInput(f), questionIds: [firstId, other.id],
        expectedRevisions: { [firstId]: f.questions[0]!.cardRevision, [other.id]: other.cardRevision } }, () => undefined)).toThrow('another project');
      expect(agentQuestions(f.store, f.project.id).every((row) => row.answerId === null)).toBe(true);
    } finally { f.store.close(); }
  });

  it('records per-recipient send failures and never pretends the agent applied the answer', () => {
    const f = fixture();
    try {
      const result = answerAgentQuestions(f.store, answerInput(f), (sessionId) => {
        if (sessionId === f.runs[1]!.id) throw new Error('Synthetic PTY write failure');
      });
      expect(result.map((row) => row.delivery)).toEqual(['delivered', 'failed']);
      expect(result[1]!.deliveryNote).toContain('Synthetic PTY');
      const failed = result[1]!;
      f.store.finishSession(failed.sessionId, 'stopped', null);
      expect(() => requireConfirmedAnswers(f.store.db, failed.cardId)).toThrow('Zustellung unklar');
      const after = agentQuestions(f.store, f.project.id).find(q => q.id === failed.id);
      expect(after).toMatchObject({ blocked: 'unverified', canRevise: true });
      const [confirmed] = answerAgentQuestions(f.store, { ...answerInput(f, [1]), expectedAnswerId: failed.answerId! }, vi.fn());
      expect(confirmed!.delivery).toBe('prepared');
      expect(() => requireConfirmedAnswers(f.store.db, failed.cardId)).not.toThrow();
      expect(result.every((row) => row.answerId === result[0]!.answerId)).toBe(true);
      expect(agentQuestions(f.store, f.project.id)[0]!.delivery).toBe('open');
    } finally { f.store.close(); }
  });

  it('keeps multiline decision text inside one terminal message per recipient', () => {
    const f = fixture();
    try {
      const sent: string[] = [];
      answerAgentQuestions(f.store, { ...answerInput(f), answer: 'First line\nSecond line\u001b[31m' }, (_sessionId, text) => sent.push(text));
      expect(sent).toHaveLength(2);
      expect(sent[0]).not.toMatch(/[\r\n\u001b]/);
      expect(sent[0]).toContain('First line Second line');
    } finally { f.store.close(); }
  });

  it('rejects a terminal payload that would exceed the adapter limit before saving', () => {
    const f = fixture();
    try {
      const longQuestion = recordAgentQuestion(f.store, { sessionId: f.runs[0]!.id, requestId: randomUUID(), question: '\\'.repeat(2_000) });
      const second = f.questions[1]!;
      const input = { projectId: f.project.id, questionIds: [longQuestion.id, second.id],
        expectedRevisions: { [longQuestion.id]: longQuestion.cardRevision, [second.id]: second.cardRevision }, answer: '\\'.repeat(4_000) };
      expect(() => answerAgentQuestions(f.store, input, () => undefined)).toThrow('too long');
      expect(agentQuestions(f.store, f.project.id).every((row) => row.answerId === null)).toBe(true);
    } finally { f.store.close(); }
  });

  it('accepts a card-scoped question from the loopback token even when metadata edits are disabled', async () => {
    const f = fixture();
    const bridge = new AgentCardMetadataBridge(f.store, () => undefined);
    await bridge.start();
    try {
      const env = bridge.environment(f.runs[0]!.id);
      expect(env.BRANCHLOOM_CARD_METADATA_URL).toBeUndefined();
      expect(bridge.instructions(f.project.id)).toContain('BRANCHLOOM_AGENT_QUESTION_URL');
      const token = env.BRANCHLOOM_AGENT_QUESTION_TOKEN!;
      const url = env.BRANCHLOOM_AGENT_QUESTION_URL!;
      const requestId = randomUUID();
      const request = () => fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, question: 'Should archived projects be editable?' }) });
      const first = await request();
      expect(first.status).toBe(200);
      expect((await request()).status).toBe(200);
      expect((await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: 'https://invalid.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: randomUUID(), question: 'Forbidden origin?' }) })).status).toBe(403);
      expect(agentQuestions(f.store, f.project.id).filter((row) => row.sessionId === f.runs[0]!.id)).toHaveLength(2);
      bridge.revoke(f.runs[0]!.id);
      expect((await request()).status).toBe(401);
    } finally { bridge.close(); f.store.close(); }
  });

  it('delivers one decision to two real isolated CLI sessions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-shared-question-live-')); roots.push(root);
    const repo = join(root, 'repo'); mkdirSync(repo);
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 10_000 });
      if (result.status !== 0) throw new Error(String(result.stderr || result.error));
    };
    git('init', '-q'); writeFileSync(join(repo, 'README.md'), 'synthetic project');
    git('add', 'README.md'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    const script = join(root, 'question-agent.cjs');
    writeFileSync(script, `const { randomUUID } = require('node:crypto');
(async () => {
  const response = await fetch(process.env.BRANCHLOOM_AGENT_QUESTION_URL, {
    method: 'POST', headers: { Authorization: 'Bearer ' + process.env.BRANCHLOOM_AGENT_QUESTION_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: randomUUID(), question: 'May archived projects be edited?' })
  });
  if (!response.ok) throw new Error('Question tool: ' + response.status);
  console.log('QUESTION_POSTED');
  let received = '';
  process.stdin.on('data', (chunk) => { received += String(chunk); if (received.includes('Archived projects are read-only.')) { console.log('ANSWER_RECEIVED'); process.exit(0); } });
  process.stdin.resume();
})().catch((error) => { console.error(error.message); process.exit(1); });\n`);
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic live', path: repo });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const agent = store.saveAgent({ name: 'Question fixture', kind: 'custom', command: process.execPath, args: [script], model: null, enabled: true });
    const cards = ['Frontend', 'Backend'].map((title) => store.createCard({ projectId: project.id, columnId, title }));
    const bridge = new AgentCardMetadataBridge(store, () => undefined);
    await bridge.start();
    const runner = new SessionRunner(store, () => undefined, () => undefined, bridge);
    try {
      const runs = cards.map((card) => runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: true }));
      let pending = agentQuestions(store, project.id);
      for (let attempt = 0; attempt < 100 && pending.length < 2; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        pending = agentQuestions(store, project.id);
      }
      expect(pending).toHaveLength(2);
      const delivered = answerAgentQuestions(store, { projectId: project.id, questionIds: pending.map((item) => item.id),
        expectedRevisions: Object.fromEntries(pending.map((item) => [item.id, item.cardRevision])), answer: 'Archived projects are read-only.' },
      (sessionId, text) => runner.send({ sessionId, text }));
      expect(delivered.map((item) => item.delivery)).toEqual(['delivered', 'delivered']);
      for (let attempt = 0; attempt < 100 && runs.some((run) => store.session(run.id).state === 'running'); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      for (const run of runs) {
        expect(store.session(run.id)).toMatchObject({ state: 'exited', exitCode: 0 });
        expect(store.session(run.id).output).toContain('ANSWER_RECEIVED');
      }
    } finally { runner.dispose(); bridge.close(); store.close(); }
  }, 30_000);
});
