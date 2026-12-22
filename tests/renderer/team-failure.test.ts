import { expect, it } from 'vitest';
import { teamFailure } from '../../src/renderer/team-failure';

const wrapped = (message: string) => Error(`Error invoking remote method 'teamBoard': Error: ${message}`);

it.each([
  ['Coordinator is unavailable.', 'Der Teamserver ist gerade nicht erreichbar.'],
  ['Coordinator request failed (HTTP 503).', 'Der Teamserver ist gerade nicht erreichbar.'],
  ['Team access was revoked or is unavailable.', 'Dein Teamzugang ist nicht mehr gültig.'],
  ['Team action is not permitted', 'Dafür hast du in diesem Projekt kein Recht.'],
  ['Team account changed before the request was sent.', 'Das Teamkonto auf diesem Gerät hat gewechselt.'],
  ['This team workspace is not saved on this device.', 'Dieser Teamzugang ist auf diesem Gerät nicht gespeichert.'],
  ['Card changed. Reload before applying this team action.', 'Die Karte wurde inzwischen geändert.'],
  ['Team card is unavailable.', 'Diese Karte ist im Team nicht mehr verfügbar.'],
  ['Coordinator returned an invalid team board.', 'Der Teamserver hat unerwartet geantwortet.'],
])('explains "%s"', (message, start) => {
  expect(teamFailure(wrapped(message), 'de')).toMatch(new RegExp('^' + start));
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
    expect(teamFailure(wrapped(message), language)).not.toBe(teamFailure(wrapped(message), 'de'));
    expect(teamFailure(wrapped(message), language)).not.toContain('Coordinator');
  }
});

it('keeps an unknown reason readable instead of hiding it', () => {
  expect(teamFailure(wrapped('Der Ordner fehlt.'), 'de')).toBe('Der Ordner fehlt.');
  // An uncertain result is more than an outage. Its own wording must survive.
  expect(teamFailure(wrapped('Coordinator is unavailable. The member result receipt remains uncertain.'), 'de'))
    .toBe('Coordinator is unavailable. The member result receipt remains uncertain.');
});
