// @vitest-environment jsdom
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { cardText } from '../../src/renderer/components/card-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { CardCriterion } from '../../src/shared/card-acceptance';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { clearShown, leftInGerman, show } from './shown-language';

const stamp = '2028-01-01T10:00:00.000Z';
const card = { id: 'till', projectId: 'project', columnId: 'todo', title: 'Till', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null } as Card;
const point = (id: string, more: Partial<CardCriterion> = {}): CardCriterion => ({ id, cardId: 'till', text: `Point ${id}.`, position: 0, createdAt: stamp, updatedAt: stamp, evidence: [], ...more });
const proof = { id: 'e', kind: 'qa' as const, sourceId: 'report', sourceAvailable: true, sourceStatus: 'passed', sourceLabel: 'Browser-QA', currentForCriterion: true, note: 'Seen on the page.', linkedAt: stamp } as CardCriterion['evidence'][number];

const shown = async (criteria: CardCriterion[], { count = criteria.length, language = 'de' as LanguagePreference, more = {}, row = card } = {}) => {
  const saved = vi.fn(), api = { cardCriteria: vi.fn(async () => criteria), cardQaReports: vi.fn(async () => [] as object[]), listReviewComments: vi.fn(async () => []), cardWatchCheck: async () => null,
    criteriaOverview: async () => ({ open: [], proposals: [], asking: false }), createCardCriterion: vi.fn(async ({ text }: { text: string }) => criteria = [...criteria, point('new', { text })]), ...more };
  const host = await show(language, api, <CardAcceptancePanel card={row} agents={[]} count={count} onOpenEvidence={() => undefined} onSaved={saved} />);
  return { host, api, saved, group: host.querySelector<HTMLDetailsElement>('.card-acceptance')! };
};
afterEach(clearShown);

describe('when a card is done', () => {
  it('says so with the number of points, open only when there are some', () => {
    const group = (count: number) => renderToStaticMarkup(<CardAcceptancePanel card={card} agents={[]} count={count} onOpenEvidence={() => undefined} />);
    expect(group(3)).toMatch(/<details[^>]* open=""[^>]*><summary>Fertig, wenn … \(3\)<\/summary>/);
    expect(group(0)).toMatch(/<details(?![^>]* open)[^>]*><summary>Fertig, wenn …<\/summary>/);
  });

  it('lists the points in plain words, without asking for anything that only an expert knows', async () => {
    const { host } = await shown([point('a'), point('b', { evidence: [proof] })]);
    expect(host.querySelector('summary')!.textContent).toBe('Fertig, wenn … (2)');
    expect([...host.querySelectorAll('.card-acceptance-item strong')].map(item => item.textContent)).toContain('Point a.');
    expect(host.textContent).not.toMatch(/Prüfverweis|Browser-QA-Bericht|Diff-Kommentar|Quellen aktualisieren/);
    expect(host.querySelectorAll('.card-acceptance-evidence')).toHaveLength(1);
    expect(host.textContent).toContain('Seite geprüft, keine Fehler erfasst');
  });

  it('explains what the points are for as long as there are none', async () => {
    const { host, api, saved } = await shown([]);
    expect(host.textContent).toContain('Woran merkst du, dass die Karte fertig ist?');
    const input = host.querySelector<HTMLInputElement>('.card-acceptance-create input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'It is green.'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.card-acceptance-create button')!.click(); });
    expect(api.createCardCriterion).toHaveBeenCalledWith({ cardId: 'till', text: 'It is green.' });
    expect(host.querySelector('summary')!.textContent).toBe('Fertig, wenn … (1)');
    // The board shows the number as well.
    expect(saved).toHaveBeenCalledOnce();
  });

  it('finds new checks of the page by itself when somebody wants to prove a point', async () => {
    const { host, api } = await shown([point('a')]);
    const edit = host.querySelector<HTMLDetailsElement>('.card-acceptance-edit')!, toggle = (open: boolean) => act(async () => { edit.open = open; edit.dispatchEvent(new Event('toggle')); await Promise.resolve(); });
    await vi.waitFor(() => expect(edit.textContent).toContain('Beides gibt es hier noch nicht.'));
    expect(edit.querySelector('select')).toBeNull();
    api.cardQaReports.mockResolvedValue([{ id: 'report', endedAt: stamp, status: 'passed', requestedUrl: 'http://localhost/till' }]);
    await toggle(false); await toggle(true);
    await vi.waitFor(() => expect([...edit.querySelectorAll('option')].map(item => item.value)).toEqual(['', 'qa:report']));
    expect(edit.textContent).toContain('http://localhost/till');
    api.cardQaReports.mockRejectedValue(new Error('locked'));
    await toggle(false); await toggle(true);
    await vi.waitFor(() => expect(edit.textContent).toContain('Einige Belege konnten nicht geladen werden.'));
    expect(edit.textContent).not.toContain('Beides gibt es hier noch nicht.');
  });

  it('shows an archived card its points without any way to change them', async () => {
    const { host } = await shown([point('a')], { row: { ...card, archivedAt: stamp } });
    expect(host.textContent).toContain('Point a.');
    expect(host.querySelector('.card-acceptance-edit')).toBeNull();
    expect(host.querySelector('.card-acceptance-create')).toBeNull();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves nothing in German for %s', async language => {
    const { host } = await shown([point('a'), point('b', { evidence: [proof, { ...proof, id: 'f', currentForCriterion: false }] })], { language });
    expect(leftInGerman(host, language, cardText, ['Point', 'Seen', 'Browser-QA'])).toEqual([]);
    await clearShown();
    expect(leftInGerman((await shown([], { language })).host, language, cardText, [])).toEqual([]);
  });

  it('has its number on the board', () => {
    const board = (criteriaCounts?: Record<string, number>, more: Partial<ProjectSnapshot> = {}) => renderToStaticMarkup(createElement(BoardView, { mutate: async <T,>(action: () => Promise<T>) => action(), snapshot: {
      project: { id: 'project', name: 'Sample', path: '/synthetic', createdAt: stamp }, columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [card], agents: [], sessions: [], workflows: [], notes: [], ...(criteriaCounts && { criteriaCounts }), ...more } as unknown as ProjectSnapshot }));
    expect(board({}, { cardQuestions: { till: 2 } })).toMatch(/class="task-card-asks"[^>]*title="2 offene Fragen vor dem Start"/);
    expect(board({ till: 3 })).toMatch(/class="task-card-points"[^>]*title="Fertig, wenn … \(3\)"/);
    expect(board()).not.toContain('task-card-points');
    expect(board()).not.toContain('task-card-asks');
  });
});
