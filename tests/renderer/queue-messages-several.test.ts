import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { SLOT_WAIT_TEXT } from '../../src/main/device-runs';
import { SlowGit } from '../../src/main/git-defaults';
import { PENDING_REVIEW_TEXT } from '../../src/main/pending-reviews';
import { shownFailure } from '../../src/renderer/phrase-book';
import * as shared from '../../src/shared/queue-cards';

const notes = [shared.WAITING_FOR_CARDS, shared.WAITING_FOR_APPROVAL, shared.WAITING_FOR_LIMIT, shared.WAITING_FOR_GIT, shared.PROJECT_FOLDER_BUSY, shared.PROJECT_FOLDER_NEXT];
/** As the main process saves them. A changed wording there must also be changed here. */
const saved = [
  'Von dir angehalten. Setze die Karte fort, wenn sie weiterlaufen soll.',
  'Wireframe der Karte speichern und freigeben. Danach die Karte fortsetzen.',
  'Der Haltepunkt der Karte ist erreicht. Setze sie fort, wenn sie weiterlaufen soll.',
  'Die Karte ist angehalten. Setze sie fort, wenn sie weiterlaufen soll.',
  'Der automatische npm-Test fehlt, ist fehlgeschlagen oder passt nicht mehr zum freigegebenen Skript- und Git-Stand. Karte und Testbeleg prüfen.',
  'Ein neuerer Browser-QA-Bericht liegt nach dem automatischen Beleg vor. Bericht und Karte prüfen.',
  'Das Nachbessern nach der Prüfung ist gescheitert. Die Punkte stehen an der Karte.',
  'Der Test dieser Karte ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.',
  'Bereits laufende Agenten dürfen ihren Schritt beenden.',
  'Automatischer Kartentest nicht bestanden: ',
  'Automatische Browser-QA nicht bestanden: ',
];
const foreign = ['en', 'fr', 'zh-CN', 'ru'] as const;

it.each(notes)('says what the queue waits for in every language: %s', (text) => {
  expect(shownFailure('de', text)).toBe(text);
  expect(new Set([text, ...foreign.map(language => shownFailure(language, text))]).size).toBe(5);
});

it.each(saved)('knows a reason the queue saves: %s', (text) => {
  expect(readFileSync(resolve('src/main/queue.ts'), 'utf8')).toContain(text);
  const whole = text.endsWith(': ') ? `${text}verify` : text;
  expect(new Set([whole, ...foreign.map(language => shownFailure(language, whole))]).size).toBe(5);
});

it.each([
  'Die Änderungen von Vorgänger „{0}“ liegen ohne Commit im Projektordner. Vor dem Start dieser Queue-Karte committen.',
  'Der Arbeitsordner dieser Karte ist älter als das Ergebnis von Vorgänger „{0}“. Vor dem Start dieser Queue-Karte aktualisieren.',
])('says in every language why the code of a card before would be missing: %s', (text) => {
  expect(readFileSync(resolve('src/main/queue-git-dependencies.ts'), 'utf8')).toContain(text.replace('{0}', '${title}'));
  const whole = text.replace('{0}', 'Tomaten'), shown = foreign.map(language => shownFailure(language, whole));
  expect(new Set([whole, ...shown]).size).toBe(5);
  for (const item of shown) { expect(item).toContain('Tomaten'); expect(item).not.toMatch(/Vorgänger|Queue-Karte/); }
});

it('says in every language that Git was too slow for the start of a card', () => {
  for (const text of [SlowGit.text, `Workflow-Start fehlgeschlagen: ${SlowGit.text}`]) {
    expect(shownFailure('de', text)).toBe(text);
    const shown = foreign.map(language => shownFailure(language, text));
    expect(new Set([text, ...shown]).size).toBe(5);
    for (const item of shown) expect(item).not.toMatch(/gebraucht|Versuch es|fehlgeschlagen/);
  }
});

it('says in every language that a card waits for the test, the design review or the corrections of another one', () => {
  for (const text of [SLOT_WAIT_TEXT.review, ...Object.values(PENDING_REVIEW_TEXT).map(reason => `Vorgänger „Tomaten“ – ${reason}`)])
    for (const language of foreign) expect(shownFailure(language, text), text).not.toMatch(/geprüft|nachgebessert|steht noch aus|Vorgänger|Wartet/);
});

it('says in every language why the test of a card failed or does not count, also in the note of a paused queue', () => {
  const failed = '„npm run verify“ ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.';
  const changed = 'Das Ergebnis von „npm run verify“ gilt nicht. Während der Test lief, haben sich Dateien, die Karte oder das Projekt geändert.';
  const paused = (reason: string) => `Automatischer Kartentest angehalten: ${reason} Test- und Git-Stand prüfen; Queue bewusst fortsetzen.`;
  for (const reason of [failed, changed]) {
    expect(readFileSync(resolve('src/main/queue.ts'), 'utf8')).toContain(reason.replace('verify', '${test.scriptName}'));
    for (const text of [`Automatischer Kartentest nicht bestanden: ${reason}`, paused(reason)]) {
      const shown = foreign.map(language => shownFailure(language, text));
      expect(shownFailure('de', text)).toBe(text);
      expect(new Set([text, ...shown]).size).toBe(5);
      for (const item of shown) { expect(item).toContain('npm run verify'); expect(item).not.toMatch(/fehlgeschlagen|gilt nicht|Während|geschrieben|\.\.|。\.|。。/); }
    }
  }
  expect(shownFailure('en', paused(failed))).toBe('Automatic card test stopped: “npm run verify” failed. What it wrote is on the card. Check the test and Git state, then continue the queue yourself.');
  // A report that comes without a full stop, and one that was saved before this wording.
  expect(shownFailure('de', paused('Project not found.'))).not.toContain('not found');
  expect(shownFailure('en', paused('npm run verify endete mit failed..'))).toBe('Automatic card test stopped: npm run verify endete mit failed.. Check the test and Git state, then continue the queue yourself.');
});

it('keeps titles and numbers inside a reason', () => {
  const failed = 'Drei Karten nacheinander sind gescheitert, zuletzt „Tomaten“. Es starten keine neuen Karten. Prüfe die Ursache, bevor du die Warteschlange fortsetzt.';
  expect(shownFailure('en', failed)).toBe('Three cards in a row have failed, most recently “Tomaten”. No new cards start. Check the cause before you continue the queue.');
  const end = 'Queue-Endzeit 23.12.2026, 20:00:00 erreicht. Stopp von 3 Queue-Agenten angefordert. Das Prozessende ist noch nicht bestätigt. Es starten keine weiteren Schritte oder Karten. Danach Ergebnis prüfen, Workflow und Queue ausdrücklich fortsetzen.';
  for (const language of foreign) {
    expect(shownFailure(language, failed)).toContain('Tomaten');
    expect(shownFailure(language, failed)).not.toContain('gescheitert');
    expect(shownFailure(language, end)).toMatch(/3/);
    expect(shownFailure(language, end)).not.toContain('angefordert');
    expect(shownFailure(language, 'Stopp konnte bei 1 von 3 Queue-Agenten nicht bestätigt werden. Sitzungen prüfen.')).not.toContain('Stopp');
  }
});
