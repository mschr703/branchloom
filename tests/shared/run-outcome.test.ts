import { describe, expect, it } from 'vitest';
import { runOutcome } from '../../src/shared/run-outcome';

const notes = (text: string, open = '') => ({ new: text, use: 'ShopService.buyHat(player, id)', checked: 'npm test', open });

describe('what a handoff says to somebody who does not program', () => {
  it('takes the first line as the sentence and the lines below as what is new', () => {
    expect(runOutcome(notes('Players can buy hats in the shop now.\n\n- Eight hats, each with its own price\n* A bought hat is worn at once', '- The hats have no pictures yet\n2. Prices are not balanced')))
      .toEqual({ sentence: 'Players can buy hats in the shop now', points: ['Eight hats, each with its own price', 'A bought hat is worn at once'],
        open: ['The hats have no pictures yet', 'Prices are not balanced'] });
  });

  it.each([
    ['a list from an older run', '- Added a shop\n- Added hats'],
    ['a heading', '# Shop\nHats'],
    ['a name from the code', 'Added buyHat() to the shop'],
    ['a name in camel case', 'The shopService knows hats now'],
    ['a file', 'Hats are in src/shop/hats.lua'],
    ['a short file name', 'Prices moved to prices.json'],
    ['a commit', 'Finished in 3fa94bc21d'],
    ['an announcement', 'What is new:\nHats'],
    ['a sentence nobody reads', 'Hats '.repeat(40)],
  ])('never makes %s the headline, and keeps every word', (_, text) => {
    const { sentence, points } = runOutcome(notes(text));
    expect(sentence).toBeNull();
    expect(points).toHaveLength(text.split('\n').length);
  });

  it.each(['Der Markt schließt jetzt um 22 Uhr.', 'Boats no longer tip over, e.g. in tight curves.', '玩家现在可以在商店购买帽子。', 'Игроки могут покупать шляпы.', 'Preise sind 10/20 Münzen.'])(
    'accepts a plain sentence: %s', text => expect(runOutcome(notes(text)).sentence).toBe(text.replace(/[.。]$/, '')));

  it.each(['Nothing.', 'none', '-', 'Nichts', 'Nichts mehr offen.', 'Rien.', '无', 'Нет', 'N/A', 'Nothing is missing.'])('says nothing where the agent wrote "%s"', text => {
    expect(runOutcome(notes('Hats are here', text)).open).toEqual([]);
  });

  it('tells a question to the team apart from what is still missing', () => {
    expect(runOutcome(notes('The sign is up', 'The hours are missing.\nQuestion: Which hours?\nThe game names none.'))).toEqual(
      { sentence: 'The sign is up', points: [], open: ['The hours are missing.'], question: 'Which hours? The game names none.' });
    expect(runOutcome(notes('Nothing yet', '**Question:** Coins or stars?'))).toMatchObject({ open: [], question: 'Coins or stars?' });
    // Without the line "Open" it stands below whatever came last.
    expect(runOutcome({ ...notes('The sign is up', ''), new: 'The sign is up\nQuestion: Which hours?' })).toEqual({ sentence: 'The sign is up', points: [], open: [], question: 'Which hours?' });
    expect(runOutcome({ ...notes('The sign is up', ''), checked: 'Read the file.\nQuestion: Which hours?' }).question).toBe('Which hours?');
    expect(runOutcome(notes('The sign is up', 'Question:'))).toEqual({ sentence: 'The sign is up', points: [], open: [] });
  });

  it('claims nothing without a handoff', () => {
    for (const missing of [null, undefined]) expect(runOutcome(missing)).toEqual({ sentence: null, points: [], open: [] });
    expect(runOutcome(notes(''))).toEqual({ sentence: null, points: [], open: [] });
  });
});
