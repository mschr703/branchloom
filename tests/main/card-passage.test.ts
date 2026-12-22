import { expect, it } from 'vitest';
import { findPassage, holdsPassage, PASSAGE_LIMIT } from '../../src/shared/card-passage';

const card = ['Steg am Kai', 'Der Steg steht.\nJetzt  wartet er auf die „Abnahme“. Danach kommt das Geländer.'];

it('finds whole sentences, whatever the spelling, spaces or quotation marks of the quote', () => {
  expect(findPassage(card, 'wartet er auf die ABNAHME')).toBe('Jetzt wartet er auf die „Abnahme“.');
  expect(findPassage(card, '"Der Steg steht. Jetzt wartet er"')).toBe('Der Steg steht. Jetzt wartet er auf die „Abnahme“.');
  expect(findPassage(card, 'steg am kai')).toBe('Steg am Kai');
});

it('finds nothing that the card does not say, nothing too short and nothing across a gap', () => {
  for (const quote of ['Steg ist abgenommen', '', '  „“ ', 'auf', 'Kai Der Steg', 'steht. Danach kommt']) expect(findPassage(card, quote)).toBeUndefined();
  expect(findPassage(['Ist noch nicht\n[…]\nfertig.'], 'noch nicht […] fertig')).toBeUndefined();
  expect(findPassage(['Eins ist da. Zwei ist da. Drei ist da. Vier ist da.'], 'Eins ist da. Zwei ist da. Drei ist da. Vier')).toBeUndefined();
  expect(findPassage(['Fertig ' + 'x'.repeat(PASSAGE_LIMIT)], 'fertig')).toBeUndefined();
});

it('accepts only a passage exactly as it was found', () => {
  for (const quote of ['steg steht', 'wartet er auf', 'steht. jetzt']) expect(holdsPassage(card, findPassage(card, quote)!)).toBe(true);
  for (const passage of ['wartet er auf', 'der steg steht.', 'Der Steg steht. ', 'Der Steg fehlt.']) expect(holdsPassage(card, passage)).toBe(false);
});
