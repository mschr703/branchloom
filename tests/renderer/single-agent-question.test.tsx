// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentQuestion } from '../../src/shared/agent-questions';
import { AgentQuestions } from '../../src/renderer/components/AgentQuestions';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const originalApi = Object.getOwnPropertyDescriptor(window, 'studio');
const originalAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalApi) Object.defineProperty(window, 'studio', originalApi); else Reflect.deleteProperty(window, 'studio');
  if (originalAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', originalAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('keeps the question of a run that has ended open for an answer', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  const ended: AgentQuestion = { id: 'question-2', projectId: 'project-1', cardId: 'card-1', cardTitle: 'Forest', sessionId: 'session-1', agentName: 'Claude Code', cardRevision: 1, currentRevision: 1,
    cardArchived: false, sessionState: 'exited', question: 'May I use the old tool?', askedAt: '2026-11-26T09:00:00.000Z', answerId: null, answer: null, answerSource: null,
    answeredAt: null, delivery: 'open', deliveredAt: null, deliveryNote: null, receivable: false, ended: true };
  const saved: AgentQuestion = { ...ended, id: 'question-3', ended: false, answerId: 'answer', answer: 'No.', delivery: 'prepared' };
  const working: AgentQuestion = { ...ended, id: 'question-4', cardId: 'card-2', ended: false, sessionState: 'running', receivable: true, oneShot: true };
  Object.defineProperty(window, 'studio', { configurable: true, value: { agentQuestions: vi.fn(async () => [ended, saved, working]) } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<AgentQuestions projectId="project-1" onOpenCard={() => undefined} onOpenSession={() => undefined} />); });
    const row = (id: string) => host.querySelector(`[data-agent-question-id="${id}"]`)!;
    expect(row('question-2').closest('details')).toBeNull();
    expect(row('question-2').textContent).toContain('Der Lauf ist zu Ende. Mit deiner Antwort macht der Agent weiter.');
    expect([...row('question-2').querySelectorAll('button')].map(button => button.textContent)).toContain('Antworten');
    expect(row('question-4').textContent).toContain('Der Agent arbeitet noch. Deine Antwort bekommt er mit dem nächsten Lauf.');
    expect(row('question-3').closest('details')).not.toBeNull();
    expect(row('question-3').textContent).toContain('geht beim nächsten Start der Karte mit');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('lets a user answer one receivable question from the decision view', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  const question: AgentQuestion = {
    id: 'question-1', projectId: 'project-1', cardId: 'card-1', cardTitle: 'Login',
    sessionId: 'session-1', agentName: 'Codex', cardRevision: 2, currentRevision: 2,
    cardArchived: false, sessionState: 'running', question: 'Which sign-in flow should I build?',
    askedAt: '2026-11-26T09:00:00.000Z', answerId: null, answer: null, answerSource: null,
    answeredAt: null, delivery: 'open', deliveredAt: null, deliveryNote: null, receivable: true,
  };
  let answered = false;
  const agentQuestions = vi.fn().mockImplementation(async () => [answered ? { ...question, answerId: 'answer-1',
    answer: 'Email first.', answerSource: 'user', delivery: 'delivered', receivable: false } : question]);
  const answerAgentQuestions = vi.fn().mockImplementation(async () => { answered = true; return []; });
  Object.defineProperty(window, 'studio', { configurable: true, value: { agentQuestions, answerAgentQuestions } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<AgentQuestions projectId="project-1" onOpenCard={() => undefined} onOpenSession={() => undefined} />); });
    const choose = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Antworten');
    expect(choose).toBeDefined();
    expect(choose?.getAttribute('aria-label')).toBe('Antworten · Codex · Login');
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(host.querySelector('.agent-question-from time')?.getAttribute('datetime')).toBe(question.askedAt);
    expect(host.querySelector('.agent-question-from .agent-identity__name')?.textContent).toBe(question.agentName);
    expect(host.querySelector('.agent-question-choice small')?.textContent).toBe('Login');
    expect(host.querySelector('.agent-question-choice small')?.getAttribute('title')).toContain('Revision 2');
    expect(answerAgentQuestions).not.toHaveBeenCalled();
    await act(async () => { choose?.click(); });
    const answer = host.querySelector<HTMLTextAreaElement>('textarea');
    expect(answer).not.toBeNull();
    expect(host.textContent).toContain('Prüfe die ursprüngliche Frage und die betroffene Sitzung.');
    expect(answer?.closest('label')?.textContent).toBe('Antwort');
    expect(host.querySelector('.agent-question-recipients')?.textContent).toContain('Codex · Sitzung #session-');
    expect(host.querySelector('.agent-question-recipients')?.textContent).toContain('Login · Revision 2');
    expect(answerAgentQuestions).not.toHaveBeenCalled();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(answer, 'Email first.');
      answer?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort senden');
    expect(send?.disabled).toBe(false);
    await act(async () => { send?.click(); });
    expect(answerAgentQuestions).toHaveBeenCalledWith({ projectId: 'project-1', questionIds: ['question-1'],
      expectedRevisions: { 'question-1': 2 }, answer: 'Email first.' });
    expect(host.textContent).toContain('An diese Sitzung zugestellt');
    expect(host.textContent).toContain('Email first.');
    expect(host.querySelector('.agent-question-history[open]')).not.toBeNull();
    expect(host.querySelector('.agent-question-compose')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps individual replies when all pending questions refer to the same card', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const questions = ['1', '2'].map(id => ({
    id, projectId: 'p', sessionId: 'session', agentName: 'Alex', cardId: 'card', cardTitle: 'Map',
    cardRevision: 0, currentRevision: 0, sessionState: 'running', question: 'Question ' + id,
    askedAt: '2026-11-26T09:00:00.000Z', delivery: 'open', receivable: true, answerId: null,
  }));
  vi.stubGlobal('studio', { agentQuestions: async () => questions });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<AgentQuestions projectId="p" onOpenCard={vi.fn()} onOpenSession={vi.fn()} />); });
    expect(host.querySelectorAll('.agent-question-links .secondary-button')).toHaveLength(2);
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(host.querySelector('.agent-question-list > p')).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('opens only the question linked by the feed and never redirects text to another agent', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  const questions = ['1', '2'].map(id => ({
    id, projectId: 'project', sessionId: 'session' + id, agentName: 'Agent ' + id, cardId: 'card' + id,
    cardTitle: 'Card ' + id, cardRevision: 1, currentRevision: 1, sessionState: 'running', question: 'Question ' + id,
    askedAt: '2026-11-26T09:00:00.000Z', delivery: 'open', receivable: true, answerId: null,
  }));
  const answerAgentQuestions = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    agentQuestions: async () => questions, answerAgentQuestions,
  } });
  const host = document.createElement('div');
  const root = createRoot(host);
  const consumed = vi.fn();
  const render = (id: string) => act(async () => { root.render(<AgentQuestions projectId="project"
    focusQuestion={id} onFocusConsumed={consumed} onOpenCard={vi.fn()} onOpenSession={vi.fn()} />); });
  try {
    await render('2');
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    const chosen = () => host.querySelector('.agent-question-recipients')?.textContent;
    expect(chosen()).toContain('Question 2');
    expect(chosen()).not.toContain('Question 1');
    const field = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'For agent 2 only');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await render('1');
    expect(chosen()).toContain('Question 2');
    expect(field.value).toBe('For agent 2 only');
    expect(answerAgentQuestions).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it('says that the card changed only when it asks for something else', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Both cards were edited after the question. One of them was only sorted, and then another agent started on it.
  const questions = [['edited', true], ['sorted', false]].map(([id, cardChanged]) => ({
    id, cardChanged, projectId: 'p', sessionId: 's' + id, agentName: 'Alex', cardId: 'c' + id, cardTitle: 'Card ' + id,
    cardRevision: 1, currentRevision: 2, sessionState: 'running', question: 'Question ' + id,
    askedAt: '2026-11-26T09:00:00.000Z', delivery: 'open', receivable: false, answerId: null,
  }));
  vi.stubGlobal('studio', { agentQuestions: async () => questions });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<AgentQuestions projectId="p" onOpenCard={vi.fn()} onOpenSession={vi.fn()} />); });
    const said = (id: string) => host.querySelector(`[data-agent-question-id="${id}"] .agent-question-answer`)?.textContent;
    expect(said('edited')).toBe('Karte geändert · nicht zustellbar');
    expect(said('sorted')).toBe('Neuere Kartensitzung · nicht zustellbar');
  } finally { act(() => root.unmount()); }
});

it('reveals the linked historical question and delivery status without offering an answer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const answerAgentQuestions = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    agentQuestions: async () => [{ id: 'answered', projectId: 'p', cardId: 'c', sessionId: 's',
      cardRevision: 1, agentName: 'Alex', question: 'Which branch?', askedAt: '2026-03-01T10:00:00Z',
      delivery: 'failed', answer: 'Use a new branch.', receivable: false }],
    answerAgentQuestions,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<UiLanguageContext.Provider value="en">
      <AgentQuestions projectId="p" focusQuestion="answered" onOpenCard={vi.fn()} onOpenSession={vi.fn()} />
    </UiLanguageContext.Provider>));
    const row = host.querySelector('.agent-question-history[open] [data-agent-question-id="answered"]');
    expect(row).toBe(document.activeElement);
    expect(row?.textContent).toContain('Use a new branch.');
    expect(row?.textContent).toMatch(/delivery failed/i);
    expect(host.querySelector('.agent-questions-heading')?.textContent).toContain('No questions to answer');
    expect(host.textContent).not.toMatch(/pending/i);
    expect(host.querySelector('textarea, input[type="checkbox"]')).toBeNull();
    expect(answerAgentQuestions).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); }
});
