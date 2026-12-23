// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { changelogDigest } from '../../src/renderer/changelog-digest';
import { CardStateSource } from '../../src/renderer/components/CardStateSource';
import { ChangelogReport, changelogMarkdown } from '../../src/renderer/components/ChangelogView';
import type { ProjectChangelog } from '../../src/shared/changelog';

const at = '2026-01-03T10:00:00.000Z';
const report: ProjectChangelog = { checkedAt: '2026-01-03T12:00:00.000Z', state: 'ready', projectId: 'p', period: 'day', scope: 'head', checkedWorktrees: 0, since: '2026-01-02T12:00:00.000Z', until: '2026-01-03T12:00:00.000Z',
  head: null, git: 'unavailable', commits: [], pushes: [], moreAvailable: false, issues: [], qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0,
  agentRuns: [], agentRunTotal: 0, integrationReceipts: [], integrationTotal: 0, cardEventTotal: 2, cardEvents: [
    { id: 'text', cardId: 'buoy', cardTitle: 'Boje', kind: 'moved', occurredAt: at, fromColumnName: 'Ideen', toColumnName: 'Testing', passage: 'Ist *fertig* und geprüft.' },
    { id: 'plain', cardId: 'pier', cardTitle: 'Steg', kind: 'moved', occurredAt: at, fromColumnName: 'Ideen', toColumnName: 'Review' }] } as unknown as ProjectChangelog;
const page = (markup: string) => new DOMParser().parseFromString(markup, 'text/html').body;

it('says in the history that a person confirmed the state, and never that a run or a check did', () => {
  const [text, plain] = ['card:text', 'card:plain'].map(id => changelogDigest(report, 1_000).days.flatMap(day => day.entries).find(entry => entry.id === id)!);
  expect(text!.detail).toBe('Von „Ideen“ nach „Testing“ verschoben · von einer Person nach dem Kartentext bestätigt: „Ist *fertig* und geprüft.“ · kein Agentenlauf, keine Prüfung');
  expect(plain!.detail).toBe('Von „Ideen“ nach „Review“ verschoben');
  const stories = page(renderToStaticMarkup(<ChangelogReport result={report} onOpenSession={() => undefined} />)).querySelector('#project-results')!.textContent;
  expect(stories).toContain('von einer Person nach dem Kartentext bestätigt: „Ist *fertig* und geprüft.“ · kein Agentenlauf, keine Prüfung');
  const markdown = changelogMarkdown(report);
  expect(markdown).toContain('kein Agentenlauf, keine Prüfung');
  // The text of a card must not format the exported report.
  expect(markdown).not.toContain('*fertig*');
});

it('calls a new card created and not moved', () => {
  const event = { id: 'new', cardId: 'crane', cardTitle: 'Kran', kind: 'moved' as const, occurredAt: at, fromColumnName: 'Testing', toColumnName: 'Testing', passage: 'Trello-Liste: Testing' };
  const created = { ...report, cardEvents: [event] };
  expect(changelogDigest(created, 1_000).days[0]!.entries[0]!.detail).toBe('In „Testing“ angelegt · von einer Person nach dem Kartentext bestätigt: „Trello-Liste: Testing“ · kein Agentenlauf, keine Prüfung');
  expect(changelogMarkdown(created)).toContain('in „Testing“ angelegt');
  expect(page(renderToStaticMarkup(<ChangelogReport result={created} onOpenSession={() => undefined} />)).textContent).not.toContain('nach „Testing“ verschoben');
  // Two columns can share a name. Without a passage it was an ordinary move.
  expect(changelogMarkdown({ ...report, cardEvents: [{ ...event, passage: undefined }] })).toContain('von „Testing“ nach „Testing“ verschoben');
});

it('names the passage on the open card only while the card stands where the person confirmed it', () => {
  const sources = { buoy: { passage: 'Ist fertig und geprüft.', at } };
  const note = page(renderToStaticMarkup(<CardStateSource cardId="buoy" sources={sources} language="de" />)).querySelector('[role="note"]')!;
  expect(note.querySelector('q')!.textContent).toBe('Ist fertig und geprüft.');
  expect(note.textContent).toContain('Diesen Stand hat eine Person nach dem Kartentext bestätigt.');
  expect(note.textContent).toContain('Kein Agentenlauf und keine Prüfung');
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const)
    expect(renderToStaticMarkup(<CardStateSource cardId="buoy" sources={sources} language={language} />)).not.toContain('Person nach');
  expect(renderToStaticMarkup(<CardStateSource cardId="pier" sources={sources} language="de" />)).toBe('');
  expect(renderToStaticMarkup(<CardStateSource cardId="pier" sources={undefined} language="de" />)).toBe('');
});
