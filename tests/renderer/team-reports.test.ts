import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { coreFailures, coreMessages } from '../../src/renderer/core-failures';
import { shownFailure } from '../../src/renderer/phrase-book';
import { teamFailure } from '../../src/renderer/team-failure';
import { teamReports } from '../../src/renderer/team-reports';

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;
const wrapped = (message: string) => Error(`Error invoking remote method 'studio:createTeamCard': Error: ${message}`);

it('says what this device reports about the team in every language, with and without the technical wrapper', () => {
  for (const [report, texts] of Object.entries(teamReports)) for (const [index, language] of languages.entries()) {
    expect(teamFailure(wrapped(report), language)).toBe(texts[index]);
    expect(shownFailure(language, wrapped(report))).toBe(texts[index]);
  }
});

it('writes every sentence in its own language and names the server the way the app does', () => {
  const wrong = Object.values(teamReports).flatMap(([de, en, fr, zh, ru]) => [
    ...[de, en, fr, zh, ru].filter(text => /Coordinator|outbox|mutation/i.test(text) || text !== text.trim()),
    ...[en, fr, zh, ru].filter(text => /[äöüßÄÖÜ„]/.test(text)), ...[en].filter(text => /[^\x00-\x7f’“”]/.test(text)),
    ...[zh].filter(text => !/\p{Script=Han}/u.test(text)), ...[ru].filter(text => !/\p{Script=Cyrillic}/u.test(text)),
  ]);
  expect(wrong).toEqual([]);
});

it('only knows what this device still reports, and nothing that another list already says', () => {
  const source = ['src/main', 'src/shared'].flatMap(folder => readdirSync(resolve(folder)).filter(name => name.endsWith('.ts'))
    .map(name => readFileSync(resolve(folder, name), 'utf8'))).join('\n');
  expect(Object.keys(teamReports).filter(report => !source.includes(report))).toEqual([]);
  expect(Object.keys(teamReports).filter(report => Object.hasOwn(coreFailures, report) || Object.hasOwn(coreMessages, report))).toEqual([]);
});

it.each([
  ['Coordinator returned unrelated team project messages.', 'Der Teamserver hat unerwartet geantwortet.'],
  ['Coordinator returned duplicate muted team topics.', 'Der Teamserver hat unerwartet geantwortet.'],
  ['Coordinator confirmed a different planning source.', 'Der Teamserver hat unerwartet geantwortet.'],
  ['Invalid team calendar event.', 'Diese Angaben passen nicht zum Teamprojekt.'],
  ['Invalid member run request.', 'Diese Angaben passen nicht zum Teamprojekt.'],
])('explains the kind of problem behind "%s"', (message, start) => {
  expect(teamFailure(wrapped(message), 'de')).toMatch(new RegExp('^' + start));
  expect(new Set(languages.map(language => teamFailure(wrapped(message), language))).size).toBe(5);
  for (const language of languages) expect(teamFailure(wrapped(message), language)).not.toMatch(/Coordinator|Invalid/);
});

it('leaves a report alone that only starts like a known one', () => {
  expect(teamFailure('Invalid Git reference refs/heads/x', 'de')).toBe('Invalid Git reference refs/heads/x');
  expect(teamFailure('toString', 'ru')).toBe('toString');
});
