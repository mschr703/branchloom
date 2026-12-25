import { describe, expect, it } from 'vitest';
import { adoptedColumn, type AdoptedColumn } from '../../src/shared/adopted-column';

const board = (...columns: Array<string | Partial<AdoptedColumn> & { name: string }>): AdoptedColumn[] =>
  columns.map((column, position) => ({ id: `c${position}`, position, ...(typeof column === 'string' ? { name: column } : column) }));
const from = (columns: AdoptedColumn[], name: string) => adoptedColumn(columns, columns.find(column => column.name === name)!.id)?.name;

describe('the column of a card whose result is in the project', () => {
  it('is the one for finished work, wherever the card stands', () => {
    const columns = board('To Do', 'Planning', 'Executing', 'Review', 'Testing', 'Done');
    for (const name of ['To Do', 'Planning', 'Executing', 'Testing', 'Done']) expect(from(columns, name)).toBe('Done');
    // The order on the board counts, not the order in the list.
    expect(from([...columns].reverse(), 'Planning')).toBe('Done');
  });

  it('knows it by its name in several languages', () => {
    for (const name of ['Fertig', 'Erledigt', 'Terminé', '已完成', 'Готово'])
      expect(from(board('To Do', 'In Arbeit', name, 'Archiv'), 'In Arbeit')).toBe(name);
  });

  it('knows a renamed one by its symbol', () => {
    expect(from(board('To Do', 'Bauen', { name: 'Im Regal', symbol: 'done' }, 'Sammlung'), 'Bauen')).toBe('Im Regal');
    // The name says it more clearly than a symbol somebody may have chosen for its looks.
    expect(from(board({ name: 'Bauen', symbol: 'done' }, 'Testen', 'Fertig'), 'Testen')).toBe('Fertig');
  });

  it('is the last one on a board without a column for finished work', () => {
    expect(from(board('To Do', 'Bauen', 'Im Regal'), 'Bauen')).toBe('Im Regal');
    expect(from(board('Offen', 'Im Regal'), 'Im Regal')).toBe('Im Regal');
  });

  it('leaves the card where it is when the last column stands for something else', () => {
    for (const last of ['Review', 'Testing', 'Blockiert', 'Backlog', 'Ideen', 'Später', 'Verworfen', "Won't do", 'Archiv', 'To Do'])
      expect(from(board('Bauen', last), 'Bauen'), last).toBe('Bauen');
    expect(from(board('Bauen', { name: 'Im Regal', autoStart: true }), 'Bauen')).toBe('Bauen');
    expect(from(board('Bauen', { name: 'Im Regal', agentId: 'agent' }), 'Bauen')).toBe('Bauen');
  });

  it('does not take a card back that somebody already moved on', () => {
    const columns = board('To Do', 'Bauen', 'Fertig', 'Veröffentlicht', 'Review');
    expect(from(columns, 'Veröffentlicht')).toBe('Veröffentlicht');
    expect(from(columns, 'Review')).toBe('Fertig');
  });

  it('has no answer for a column of another board', () => {
    expect(adoptedColumn(board('To Do', 'Fertig'), 'elsewhere')).toBeUndefined();
  });
});
