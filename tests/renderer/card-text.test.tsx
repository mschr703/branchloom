import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CardOverview } from '../../src/renderer/components/CardOverview';
import { cardExcerpt } from '../../src/renderer/components/CardText';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { Card } from '../../src/shared/types';

const text = '# Goal\nKeep the **last** purchase.\n\n- [x] Read `sale.json`\n- [ ] Pay out later\n\n> Never twice';

it('shows a short text on the board without its formatting marks', () => {
  expect(cardExcerpt(text)).toBe('Goal Keep the last purchase. Read sale.json Pay out later Never twice');
  expect(cardExcerpt('2 * 3 * 4 # not a heading')).toBe('2 * 3 * 4 # not a heading');
  expect(cardExcerpt('')).toBe('');
  expect(cardExcerpt('word '.repeat(4_000)).length).toBeLessThanOrEqual(400);
});

it('shows the description on the card the way the form previewed it', () => {
  const card = { id: 'c', title: 'Sale', description: text, archivedAt: null } as Card;
  const view = (description: string) => renderToStaticMarkup(<UiLanguageContext.Provider value="en">
    <CardOverview card={{ ...card, description }} column={undefined} columnAgent={undefined} latestSession={null} assigneeContent={null} /></UiLanguageContext.Provider>);
  expect(view(text)).toContain('<h4>Goal</h4>');
  expect(view(text)).toContain('<strong>last</strong>');
  expect(view(text)).not.toContain('# Goal');
  expect(view(Array(12).fill('line').join('\n'))).toContain('Show full description');
  expect(view(' ')).toContain('Noch kein Ziel beschrieben.');
});
