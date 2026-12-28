// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamConflict } from '../../src/shared/team-conflict';
import { TeamConflictComparison } from '../../src/renderer/components/TeamConflictComparison';
import { TopicAnswer } from '../../src/renderer/components/TeamDecisionTopics';

const scope = { projectId: 'p', workspaceId: 'w', memberId: 'anna' };
const comparison: TeamConflict = { state: 'compare', measurements: 'missing', questionId: null, stamp: 'a'.repeat(64),
  cards: ['Bahnhof', 'Gleis'], topics: ['Bau', 'Verkehr'],
  first: 'CHOICE keep\nBlick auf den See\nBrücke verlängern\nKurve prüfen',
  second: 'COUNTER change\nKurvenradius erhalten\nBahnhof versetzen\nLängerer Fußweg' };

async function show(other = 'anna', lead = true, conflict = comparison, point = true, tested?: 'passed' | 'failed', pair?: 'review') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const known = { current: [], topics: { rules: [{ id: 'a', topic: 'Bau', members: ['anna'] },
    { id: 'b', topic: 'Verkehr', members: [other] }], questions: conflict.questionId ? [{
      id: conflict.questionId, topic: 'Bau', rule: 'a', question: 'Welcher Weg?', options: ['Brücke verlängern', 'Bahnhof versetzen'], decision: null, pair,
    }] : [] } };
  const submit = vi.fn(async () => known);
  const fetch = vi.fn(async () => known);
  vi.stubGlobal('studio', { teamDecisions: fetch, decideForTeam: submit,
    teamProjectMembers: async () => ['anna', 'jo'].map(id => ({ id, role: 'admin', displayName: id, canEditDraft: true, roleRevision: 0 })) });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const reload = vi.fn();
  await act(async () => root.render(<TeamConflictComparison conflict={conflict} groupId="ab" scope={scope} name={id => id}
    reload={reload} lead={lead} disabled={false} point={point} tested={tested} />));
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => {
    const details = host.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(fetch).toHaveBeenCalledWith(scope);
  const click = (node: HTMLElement) => act(async () => { node.click(); });
  return { host, submit, reload, click };
}

it('compares consequences and separates measurements from a test ride before asking once for both cards', async () => {
  const { host, submit, click } = await show();
  expect(host.textContent).not.toContain('Empfehlung');
  expect(host.textContent).toContain('Die Wahl bleibt offen');
  expect(host.textContent).toContain('fehlen vergleichbare Messungen');
  expect(host.textContent).toContain('Kurve prüfen');
  expect(host.textContent).toContain('Längerer Fußweg');
  expect(host.textContent).toContain('keine Testfahrt');
  expect(submit).not.toHaveBeenCalled();
  const question = host.querySelector('label > input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(question, 'Welcher Weg?');
    question.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(host.querySelector('button[type=submit]')!);
  expect(submit).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'topic', change: { kind: 'ask', topic: 'Bau',
    question: 'Welcher Weg?', options: ['Brücke verlängern', 'Bahnhof versetzen'], rule: 'a', previous: null,
    conflict: { groupId: 'ab', stamp: comparison.stamp, otherTopic: 'Verkehr', otherRule: 'b' } } });
});

it('explains retaining a matching connection while keeping the test and the agent claims separate', async () => {
  const { host, submit } = await show('anna', true, { ...comparison, measurements: 'match',
    first: comparison.first.replace('keep', 'change'), second: comparison.second.replace('change', 'keep') });
  expect(host.textContent).toContain('Empfehlung · Bahnhof versetzen');
  expect(host.textContent).toContain('Beide Messdateien passen');
  expect(host.textContent).toContain('Laut Agent');
  expect(host.textContent).toContain('kein gemeinsamer Test');
  expect(submit).not.toHaveBeenCalled();
});

it.each([
  ['different files', { measurements: 'differ' }, true, 'passed', 'weicht'],
  ['no connection check', {}, false, 'passed', 'war erfolgreich'],
  ['failed combined test', { measurements: 'match' }, true, 'failed', 'fehlgeschlagen'],
  ['changed question', { measurements: 'match', state: 'review', questionId: 'old' }, true, 'passed', 'Stand hat sich geändert'],
  ['uncertain impact', { measurements: 'match', second: comparison.second.replace('change', 'unsure') }, true, 'passed', 'Wahl bleibt offen'],
] as const)('leaves the choice open with %s', async (_label, fields, point, tested, message) => {
  const { host, submit } = await show('anna', true, { ...comparison, ...fields }, point, tested);
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toContain('Empfehlung');
  expect(host.textContent).toContain('Kurve prüfen');
  expect(host.textContent).toContain('Längerer Fußweg');
  expect(submit).not.toHaveBeenCalled();
});

it('drops an earlier match when the question has changed by the time the comparison is opened', async () => {
  const { host } = await show('anna', true, { ...comparison, state: 'open', questionId: 'old', measurements: 'match' },
    true, undefined, 'review');
  expect(host.textContent).toContain('Stand hat sich geändert');
  expect(host.textContent).not.toContain('Empfehlung');
  expect(host.querySelector('input[type=radio]')).toBeNull();
});

it('retains the stated impacts but never trusts a bare preference from an older server in the decision list', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  await act(async () => root.render(<TopicAnswer item={{ id: 'old', topic: 'Bau', rule: 'a', question: 'Wo?',
    decision: null, replaces: null, options: ['Brücke', 'Bahnhof'], pair: { impacts: ['Kurve prüfen', 'Längerer Fußweg'], preferred: 0 } }}
    topics={{ rules: [], questions: [], bound: [] }} members={[]} memberId="anna" send={vi.fn()} busy={false}
    lead={false} revise={vi.fn()} />));
  expect(host.textContent).not.toContain('Empfehlung');
  expect(host.textContent).toContain('keine Prüfbelege');
  expect(host.textContent).toContain('Kurve prüfen');
  expect(host.textContent).toContain('Längerer Fußweg');
});

it('offers only a separate assignment when the roles conflict', async () => {
  const { host, submit, click } = await show('jo');
  expect(host.textContent).toContain('dieselben Personen');
  expect(host.querySelector('button[type=submit]')).toBeNull();
  await click(host.querySelectorAll('button')[1]!);
  expect(host.querySelector('input')?.value).toBe('Verkehr');
  expect(host.querySelector('input')?.readOnly).toBe(true);
  expect(submit).not.toHaveBeenCalled();
});

it('keeps the existing topic answer path for a delegate without plan permissions', async () => {
  const { host, submit, click } = await show('anna', false, { ...comparison, state: 'open', questionId: 'shared' });
  expect(host.textContent).not.toContain('Frage ändern');
  await click(host.querySelector('input[type=radio]')!);
  await click(host.querySelector('button[type=submit]')!);
  expect(submit).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'topic', change: { kind: 'answer', id: 'shared', option: 0 } });
});
