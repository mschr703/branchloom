// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanReviewPanel } from '../../src/renderer/components/PlanReviewPanel';
import { ReviewRulesPanel } from '../../src/renderer/components/ReviewRulesPanel';
import { RuleSuggestions } from '../../src/renderer/components/RuleSuggestions';
import { ruleSuggestionText } from '../../src/renderer/components/rule-suggestion-language';
import { SharedProject } from '../../src/renderer/shared-project';
import type { PlanComment, ReviewedPlan } from '../../src/shared/plan-review';
import type { ReviewRule, UpdateReviewRule } from '../../src/shared/review-rules';
import { clearShown, leftInGerman, show } from './shown-language';

const at = '2026-12-31T12:00:00.000Z', body = 'Antworte auf Deutsch.';
const rule = (more: Partial<ReviewRule> = {}): ReviewRule => ({ id: 'r1', projectId: 'garden', body, enabled: true, sourceKind: 'starter', sourceId: 'r1', sourceLabel: '', createdAt: at, updatedAt: at, ...more });
const comment: PlanComment = { id: 'c1', planId: 'plan', fingerprint: 'print', line: 1, text: 'Titel: Beete', body, createdAt: at };
const plan: ReviewedPlan = { id: 'plan', projectId: 'garden', request: 'Beete', fingerprint: 'print', state: 'open', workflowId: null, createdAt: at,
  proposal: { title: 'Beete', explanation: 'Zählen', cards: [{ title: 'Beete zählen', description: 'Alle' }], columnIds: ['build'] } };
const suggestion = { id: 's1', projectId: 'garden', body, words: 'bitte antworte auf Deutsch', source: 'manager', cardId: null, cardTitle: null, createdAt: at };

let host: HTMLElement, root: Root, rules: ReviewRule[];
const create = vi.fn(), decide = vi.fn(), outer = vi.fn();
const update = vi.fn(async ({ talkOnly, ...input }: UpdateReviewRule) => { rules = rules.map(item => ({ ...item, ...input, talkOnly: talkOnly || undefined })); return rules[0]!; });
const studio = { planComments: async () => [comment], reviewRules: async () => rules, createReviewRuleFromComment: create, updateReviewRule: update,
  ruleSuggestions: async () => [suggestion], decideRuleSuggestion: decide };
const draw = (node: React.ReactNode, shared = false) => act(async () => root.render(<SharedProject.Provider value={shared}><div onKeyDown={outer}>{node}</div></SharedProject.Provider>));
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name)!;
const press = (element: HTMLElement) => act(async () => { element.focus(); element.click(); });
const question = () => host.querySelector('fieldset');
const choices = () => [...host.querySelectorAll<HTMLInputElement>('fieldset input[type=radio]')];
const chosen = () => choices().find(input => input.checked)?.closest('label')?.textContent;
const FOR_RESULT = 'Für das Ergebnis', FOR_TALK = 'Nur wie der Agent mit mir schreibt';

beforeEach(() => {
  rules = []; outer.mockReset(); update.mockClear();
  create.mockReset().mockResolvedValue(rule()); decide.mockReset().mockResolvedValue(rule());
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); await clearShown(); vi.unstubAllGlobals(); });

describe('a comment on a plan', () => {
  it('becomes a rule only once the person has said what it is for', async () => {
    await draw(<PlanReviewPanel plan={plan} />);
    await press(button('Als Projektregel übernehmen'));
    expect(create).not.toHaveBeenCalled();
    expect(question()!.querySelector('legend')!.textContent).toBe('Wofür gilt die Regel?');
    expect(chosen()).toBe(FOR_RESULT);
    expect(document.activeElement).toBe(choices()[0]);
    expect(question()!.textContent).toContain('Fertige Karten, die noch nicht übernommen sind, brauchen dafür einen neuen Lauf.');
    await press(choices()[1]!);
    expect(chosen()).toBe(FOR_TALK);
    expect(question()!.textContent).toContain('Fertige Karten bleiben frei. Vor der Übernahme steht die Regel dort als Hinweis.');
    await press(button('Übernehmen'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', sourceKind: 'plan', sourceId: 'c1', talkOnly: true });
    expect(question()).toBeNull();
    expect(host.querySelector('.plan-review-rule')!.textContent).toBe('Ist eine Projektregel');
    expect(document.activeElement).toBe(host.querySelector('.plan-review-comment'));
  });

  it('is for the result when the person changes nothing', async () => {
    await draw(<PlanReviewPanel plan={plan} />);
    await press(button('Als Projektregel übernehmen'));
    await press(button('Übernehmen'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', sourceKind: 'plan', sourceId: 'c1', talkOnly: false });
  });

  it.each(['Cancel', 'Escape'])('stays a comment after %s, and the page behind it hears nothing of the key', async way => {
    await draw(<PlanReviewPanel plan={plan} />);
    await press(button('Als Projektregel übernehmen'));
    await press(choices()[1]!);
    if (way === 'Cancel') await press(button('Abbrechen'));
    // The large view of the changes is a dialog. The browser closes it with the key unless somebody took it.
    else await act(async () => { expect(choices()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))).toBe(false); });
    expect([question(), create.mock.calls.length, outer.mock.calls.length]).toEqual([null, 0, 0]);
    expect(document.activeElement).toBe(button('Als Projektregel übernehmen'));
    // The next time it starts from the beginning.
    await press(button('Als Projektregel übernehmen'));
    expect(chosen()).toBe(FOR_RESULT);
  });

  it('keeps the answer when saving did not work', async () => {
    create.mockRejectedValueOnce(new Error('Maximal 30 Projektregeln. Alte Regeln zuerst entfernen.'));
    await draw(<PlanReviewPanel plan={plan} />);
    await press(button('Als Projektregel übernehmen'));
    await press(choices()[1]!);
    await press(button('Übernehmen'));
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Maximal 30 Projektregeln');
    expect(chosen()).toBe(FOR_TALK);
    await press(button('Übernehmen'));
    expect(create).toHaveBeenCalledTimes(2);
    expect(question()).toBeNull();
  });

  it('is saved at once in a shared project, where every rule is for the result', async () => {
    await draw(<PlanReviewPanel plan={plan} />, true);
    await press(button('Als Projektregel übernehmen'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', sourceKind: 'plan', sourceId: 'c1' });
  });
});

describe('a suggestion', () => {
  it('asks the same, and keeps the answer while the person changes the words', async () => {
    await draw(<RuleSuggestions projectId="garden" />);
    // It came from the manager and sounds like the talk. Still nobody but the person says so.
    expect(suggestion.source).toBe('manager');
    expect(chosen()).toBe(FOR_RESULT);
    await press(choices()[1]!);
    await press(button('Ändern'));
    expect(chosen()).toBe(FOR_TALK);
    await press(button('Übernehmen'));
    expect(decide).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 's1', accept: true, body, talkOnly: true });
  });

  it('says nothing about it when it is dismissed', async () => {
    await draw(<RuleSuggestions projectId="garden" />);
    await press(choices()[1]!);
    await press(button('Verwerfen'));
    expect(decide).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 's1', accept: false });
  });

  it('does not ask in a shared project', async () => {
    await draw(<RuleSuggestions projectId="garden" />, true);
    expect(question()).toBeNull();
    await press(button('Übernehmen'));
    expect(decide).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 's1', accept: true });
  });
});

describe('the list of rules', () => {
  const list = (team = false) => draw(<ReviewRulesPanel projectId="garden" team={team} />, team);
  const row = () => host.querySelector('.review-rules-list li')!;
  const only = 'Nur fürs Gespräch, nicht fürs Ergebnis.';

  it('says at a rule that it is only about the talk, and lets the person change that', async () => {
    rules = [rule({ talkOnly: true })];
    await list();
    expect(row().textContent).toContain(only);
    await press(button('Bearbeiten'));
    expect(row().querySelector('fieldset')).not.toBeNull();
    const here = [...row().querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(here.map(input => input.checked)).toEqual([false, true]);
    await press(here[0]!);
    await press(button('Speichern'));
    expect(update).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 'r1', body, talkOnly: false });
    expect(row().textContent).not.toContain(only);
  });

  it('has neither in a shared project, and says why', async () => {
    rules = [rule({ talkOnly: true })];
    await list(true);
    expect(row().textContent).not.toContain(only);
    expect(host.textContent).toContain('In einem geteilten Projekt gilt jede Regel für das Ergebnis.');
    await press(button('Bearbeiten'));
    expect(question()).toBeNull();
    await press(button('Speichern'));
    expect(update).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', id: 'r1', body });
  });
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('asks in %s', async language => {
  rules = [rule({ talkOnly: true })];
  const page = await show(language, studio, <><RuleSuggestions projectId="garden" /><ReviewRulesPanel projectId="garden" /></>);
  const left = () => leftInGerman(page, language, ruleSuggestionText, [body, suggestion.words]);
  expect(left()).toEqual([]);
  const [, talk] = page.querySelectorAll<HTMLInputElement>('fieldset input[type=radio]');
  await press(talk!);
  expect(left()).toEqual([]);
  expect(page.textContent).toContain(ruleSuggestionText.text(language, 'Nur fürs Gespräch, nicht fürs Ergebnis.'));
});
