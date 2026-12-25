import { expect, it } from 'vitest';
import { planningDescription, shownDescriptions } from '../../src/main/planning-description';
import { suspiciousTeamPlanText } from '../../src/main/team-plan-snapshot';
import { TRELLO_CARD_LINK, withoutTrelloCardLinks } from '../../src/main/trello-card-links';

// Everything here is made up. Trello cuts the words of a long title, so number and words often have exactly 43 characters.
const words = '27-preisliste-fuer-die-neue-startseite-ordn';
const card = 'https://trello.com/c/AbCd1234';
const link = `${card}/${words}`;
const key = 'Zq7Lm2Xv9Rt4Kp8Wn3Bc6Yd1Hs5Gf0Ja7Ue2Oi9Tr4V';

it('uses examples that the check withholds today', () => {
  expect([words.length, key.length]).toEqual([43, 43]);
  expect(suspiciousTeamPlanText(link)).toBe(true);
  expect(suspiciousTeamPlanText(key)).toBe(true);
});

it.each([
  ['a plain address', `Siehe ${link}`, `Siehe ${TRELLO_CARD_LINK}`],
  ['the short form', `${card}\nPreise prüfen`, `${TRELLO_CARD_LINK}\nPreise prüfen`],
  ['an old address', 'http://trello.com/c/AbCd1234/7', TRELLO_CARD_LINK],
  ['a link from the Trello editor', `- [${link}](${link} "smartCard-inline")`, `- [${TRELLO_CARD_LINK}](${TRELLO_CARD_LINK} "smartCard-inline")`],
  ['the end of a sentence', `Erst ${link}. Dann (${link}), danach ${card}/!`, `Erst ${TRELLO_CARD_LINK}. Dann (${TRELLO_CARD_LINK}), danach ${TRELLO_CARD_LINK}!`],
  ['other letters', `${card}/12-gr%C3%B6%C3%9Fe-w%C3%A4hlen ${card}/12-größe-wählen ${card}/12-价格表`, [1, 2, 3].map(() => TRELLO_CARD_LINK).join(' ')],
])('replaces %s and lets the manager read the rest', (_name, text, shown) => {
  expect(withoutTrelloCardLinks(text)).toBe(shown);
  expect(planningDescription(text)).toEqual({ description: shown });
  expect(shownDescriptions(text)).toEqual([shown, shown]);
});

it.each([
  ['a key beside a link', `${link} ${key}`],
  ['a key in the line below', `${link}\n${key}`],
  ['a key instead of the title', `${card}/${key}`],
  ['a key after the number', `${card}/27-${key.slice(3)}`],
  ['a key as another part of the address', `${link}/${key}`],
  ['a key after a full stop', `${link}.${key}`],
  ['a key after a comma', `${link},${key}`],
  ['a key as a parameter', `${card}/27-preisliste?key=${key}`],
  ['a token behind the address', `${card}/27-preisliste#token=abc`],
  ['a password for the address', `https://mara:geheim@trello.com/c/AbCd1234/${words}`],
  ['a word that announces a password', `Passwort: ${link}`],
  ['a hidden character in the address', `https://trello.com/c/AbCd1234/\u200b${words}`],
])('still withholds %s', (_name, text) => {
  expect(planningDescription(text)).toEqual({ descriptionTruncated: true });
});

it.each([
  `https://trello.com.example.org/c/AbCd1234/${words}`, `https://nottrello.com/c/AbCd1234/${words}`, `https://trello.com-login.example/c/AbCd1234/${words}`,
  `https://boards.trello.com/c/AbCd1234/${words}`, `https://trello.co/c/AbCd1234/${words}`, `https://tre\u04cfo.com/c/AbCd1234/${words}`,
  `https://trello.com:8443/c/AbCd1234/${words}`, `https://example.org/?to=${link}`, `https://trello.com/x/AbCd1234/${words}`, `https://trello.com/c/AbCd12345/${words}`,
])('does not take %s for a card', text => {
  expect(withoutTrelloCardLinks(text)).toBe(text);
  expect(planningDescription(text)).toEqual({ descriptionTruncated: true });
});

it.each([
  'q7x2m9k4w8r3t6y1p5z0', 'abcdefghijklmnopqrstuvwxyzabcdefgh', '0123456789abcdef0123456789abcdef01234567',
])('keeps an address whose words look like the key %s', secret => {
  const text = `${card}/27-${secret}`;
  expect(withoutTrelloCardLinks(text)).toBe(text);
});

it('leaves an invitation to a board as it is', () => {
  const text = 'https://trello.com/invite/b/AbCd1234/erfunden/terminseite';
  expect(withoutTrelloCardLinks(text)).toBe(text);
});

it('reads a long text with many addresses quickly', () => {
  const text = `${link}x_ `.repeat(1_500), began = performance.now();
  expect(withoutTrelloCardLinks(text)).toBe(text);
  expect(performance.now() - began).toBeLessThan(2_000);
});
