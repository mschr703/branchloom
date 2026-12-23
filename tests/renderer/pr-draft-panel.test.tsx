// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PrDraftPreview } from '../../src/shared/types';
import { PrDraftPanel } from '../../src/renderer/components/PrDraftPanel';
import { prDraftText } from '../../src/renderer/components/pr-draft-phrases-language';
import { clearShown, leftInGerman, pieces, press, show } from './shown-language';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
const draft: PrDraftPreview = { cardId: 'task', text: '# Größe wählen', sourceHead: 'a'.repeat(40), targetHead: 'b'.repeat(40), reportCount: 1 };
const members = ['Größe wählen'];
const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')];

afterEach(clearShown);

it.each(languages)('shows the draft of a pull request in %s', async language => {
  let release = () => {};
  const answers = [() => new Promise<PrDraftPreview>(resolve => { release = () => resolve(draft); }), async () => draft, async () => ({ ...draft, sourceHead: 'c'.repeat(40) })];
  const previewPrDraft = vi.fn((_card: string, _language?: string) => answers.shift()!());
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  const host = await show(language, { previewPrDraft, cardPullRequest: async () => null }, <PrDraftPanel cardId="task" />);
  const seen = [leftInGerman(host, language, prDraftText, members)];
  await press(host, 'section[aria-label] > button');
  seen.push(leftInGerman(host, language, prDraftText, members));
  await act(async () => release());
  seen.push(leftInGerman(host, language, prDraftText, members));
  expect(pieces(host).join(' ')).toContain('aaaaaaaaaaaa');
  await act(async () => buttons(host).at(-1)!.click());
  expect(copied).toEqual([draft.text]);
  seen.push(leftInGerman(host, language, prDraftText, members));
  await act(async () => buttons(host).at(-1)!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(prDraftText.text(language, 'Git-Stand hat sich geändert. Entwurf neu laden und Änderungen erneut prüfen.'));
  expect(copied).toHaveLength(1);
  seen.push(leftInGerman(host, language, prDraftText, members));
  expect(seen.flat()).toEqual([]);
  expect(previewPrDraft.mock.calls.every(call => call[0] === 'task' && call[1] === language)).toBe(true);
});

it.each(languages)('says in %s why there is no draft and keeps what Git reports', async language => {
  const reasons = ['Im Karten-Worktree gibt es noch keinen neuen Commit für einen PR-Entwurf.', 'PR-Entwurf: Git-Daten nicht lesbar: fatal: bad object HEAD', 'Something new'];
  const host = await show(language, { cardPullRequest: async () => null, previewPrDraft: async () => { throw new Error(`Error invoking remote method 'previewPrDraft': Error: ${reasons.shift()}`); } }, <PrDraftPanel cardId="task" />);
  const said: string[] = [];
  for (let index = 0; index < 3; index++) { await press(host, 'section[aria-label] > button'); said.push(host.querySelector('[role="alert"]')!.textContent!); }
  expect(said[0]).not.toMatch(/Karten|keinen/);
  expect(said[1]).toMatch(/fatal: bad object HEAD$/);
  expect(said[1]).not.toMatch(/Entwurf|nicht/);
  expect(said[2]).toBe('Something new');
});

it('keeps the German wording', async () => {
  const host = await show('de', { cardPullRequest: async () => null, previewPrDraft: async () => ({ ...draft, reportCount: 2 }) }, <PrDraftPanel cardId="task" />);
  await press(host, 'section[aria-label] > button');
  expect(host.textContent).toContain('Quelle aaaaaaaaaaaa · Ziel bbbbbbbbbbbb · 2 lokale QA-Berichte. Änderungen am Text bleiben bis zum erneuten Laden hier sichtbar.');
  expect(buttons(host).slice(-2).map(button => button.textContent)).toEqual(['Entwurf neu laden', 'Markdown kopieren']);
});
