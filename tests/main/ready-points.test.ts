import { expect, it } from 'vitest';
import { memberPoints, writtenPoints } from '../../src/main/ready-points';
import type { TeamCardTask } from '../../src/shared/team-card-task';

it.each(['Fertig, wenn:', 'Fertig wenn:', '**Fertig, wenn:**', '## Fertig, wenn:', 'Done when:', 'Terminé quand :', 'C’est fini quand :', '完成条件：', '完成：', 'Готово, когда:'])('finds the points below “%s”', heading => {
  expect(writtenPoints(`Ein Preisschild am Automaten.\n\n${heading}\n- Der Preis steht da.\n2. Beim Kauf wird eine Münze abgezogen.\nEs läuft auf dem Handy.\n\nOffen: die Farbe.`))
    .toEqual(['Der Preis steht da.', 'Beim Kauf wird eine Münze abgezogen.', 'Es läuft auf dem Handy.']);
});

it('makes up no points', () => {
  for (const text of ['', 'Fertig, wenn der Preis da steht.', 'Fertig, wenn:', 'Fertig, wenn:\n\n', 'Ein Preisschild.\n- rot\n- blau']) expect(writtenPoints(text)).toEqual([]);
  expect(writtenPoints(`Fertig, wenn:\n${'- Punkt\n'.repeat(40)}`)).toHaveLength(10);
  expect(writtenPoints(`Fertig, wenn:\r\n- Kurz.\r\n- ${'lang '.repeat(100)}`)).toEqual(['Kurz.']);
});

it('asks for the criteria of the card before anything in its text', () => {
  const description = 'Fertig, wenn:\n- Aus dem Text.', task = (criteria: string[]) => ({ criteria }) as unknown as TeamCardTask;
  expect(memberPoints({ description, task: task(['Aus der Karte.']) })).toEqual([{ criterionId: '1', text: 'Aus der Karte.' }]);
  expect(memberPoints({ description, task: task([]) })).toEqual([{ criterionId: null, text: 'Aus dem Text.' }]);
  expect(memberPoints({ description })).toEqual([{ criterionId: null, text: 'Aus dem Text.' }]);
});
