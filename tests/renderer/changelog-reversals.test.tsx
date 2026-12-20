// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ChangelogReversal, ProjectChangelog } from '../../src/shared/changelog';
import { ChangelogReversals } from '../../src/renderer/components/ChangelogReversals';
import { changelogMarkdown } from '../../src/renderer/components/ChangelogView';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const observedAt = '2026-03-10T12:00:00.000Z';
const hashes = ['a', 'b', 'c', 'd'].map(name => name.repeat(40));
const event: ChangelogReversal = {
  reviewKey: 'b'.repeat(64), intentional: false,
  steps: [0, 1, 2].map(n => ({
    before: hashes[n]!, after: hashes[n + 1]!, observedAt,
    agentId: 'agent', agentName: 'Fixture agent', cardTitle: 'Repeated title', cardId: 'source-' + n, sessionId: 'session-' + n,
    cardRevision: n, currentRevision: n === 1 ? 2 : n,
  })),
};
const report: ProjectChangelog = {
  projectId: 'synthetic', period: 'week', scope: 'head', state: 'ready', since: '2026-03-03T12:00:00.000Z',
  until: observedAt, checkedAt: observedAt, head: hashes.at(-1)!,
  commits: hashes.map(hash => ({ hash, subject: 'Recorded commit', committedAt: observedAt })),
  moreAvailable: false, issues: [], checkedWorktrees: 0, qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0,
  agentRuns: [], agentRunTotal: 0, integrationReceipts: [], integrationTotal: 0, reversals: [event],
};
async function setup(language: LanguagePreference = 'de') {
  const write = vi.fn().mockResolvedValue({ ...event, intentional: true, reviewKey: 'c'.repeat(64) });
  const actions = { onOpenCard: vi.fn(), onOpenSession: vi.fn(), onOpenCommit: vi.fn(), onRefresh: vi.fn() };
  vi.stubGlobal('studio', { setChangelogReversalIntent: write });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('main');
  document.body.append(el);
  const root = createRoot(el);
  onTestFinished(() => { act(() => root.unmount()); el.remove(); vi.unstubAllGlobals(); });
  const render = (page = report) => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ChangelogReversals report={page} {...actions} />
  </UiLanguageContext.Provider>));
  const click = (selector: string) => act(async () => el.querySelector<HTMLElement>(selector)!.click());
  await render();
  return { write, click, render, el, ...actions };
}

it.each([['de', 'Zurück zum Ausgangsstand', 'Änderung wiederhergestellt', 'jetzt 2'],
  ['en', 'Back to the starting tree', 'Change restored', 'now 2'],
  ['fr', 'Retour à l’état initial', 'Modification rétablie', 'actuellement 2'],
  ['zh-CN', '回到初始状态', '恢复更改', '当前 2'],
  ['ru', 'Возврат к исходному состоянию', 'Изменение восстановлено', 'сейчас 2']] as const)(
  'links the observed changes to their own runs, cards and commits without deciding or exporting (%s)',
  async (language, back, repeated, revision) => {
    const view = await setup(language);
    expect(view.el.querySelector('details')?.open).toBe(false);
    await view.click('summary');
    expect(view.el.textContent).toContain(back);
    expect(view.el.textContent).toContain(repeated);
    expect(view.el.textContent).toContain(revision);
    await view.click('li:nth-child(2) button[title="session-1"]');
    expect(view.onOpenSession).toHaveBeenCalledExactlyOnceWith('session-1');
    await view.click('li:nth-child(2) div:last-child button:first-child');
    expect(view.onOpenCard).toHaveBeenCalledExactlyOnceWith('source-1');
    await view.click('li:nth-child(2) button[title="' + hashes[2] + '"]');
    expect(view.onOpenCommit).toHaveBeenCalledExactlyOnceWith(report.commits[2]);
    expect(view.write).not.toHaveBeenCalled();
    expect(changelogMarkdown(report)).not.toContain('Repeated title');
    expect(changelogMarkdown(report)).not.toContain(event.reviewKey);
  });

it('marks and clears only a reviewed sequence and refuses to imply success on a stale decision', async () => {
  const view = await setup();
  await view.click('summary');
  await view.click('.secondary-button');
  expect(view.write).toHaveBeenCalledExactlyOnceWith({ projectId: report.projectId, expectedHead: report.head,
    reviewKey: event.reviewKey, intentional: true });
  expect(view.onRefresh).toHaveBeenCalledOnce();
  const updated = { ...event, intentional: true, reviewKey: 'c'.repeat(64) };
  await view.render({ ...report, reversals: [updated] });
  expect(view.el.textContent).toContain('Markierung entfernen');
  view.write.mockRejectedValueOnce(Error('Untrusted details'));
  await view.click('.secondary-button');
  expect(view.write).toHaveBeenLastCalledWith({ projectId: report.projectId, expectedHead: report.head,
    reviewKey: updated.reviewKey, intentional: false });
  expect(view.el.querySelector('[role=alert]')?.textContent).toContain('Aktualisiere');
  expect(view.el.textContent).not.toContain('Untrusted');
  expect(view.el.textContent).toContain('Als beabsichtigt markiert');
  await view.render({ ...report, reversals: undefined });
  expect(view.el.childElementCount).toBe(0);
});
