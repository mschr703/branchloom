import { describe, expect, it } from 'vitest';
import { readActivity, TYPING_LIFETIME_MS, validPulse } from '../../src/shared/team-typing';

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

describe('readActivity', () => {
  const person = { id: uuid(1), name: 'Member', visibleForMs: 1 };

  it('accepts empty activity and preserves both visibility limits', () => {
    const empty = { people: [], manager: false };
    const people = [person, { id: uuid(2), name: 'A'.repeat(128), visibleForMs: TYPING_LIFETIME_MS }];
    expect(readActivity(empty)).toEqual(empty);
    expect(readActivity({ people, manager: true })).toEqual({ people, manager: true });
  });

  it('accepts 100 distinct people but rejects 101', () => {
    const people = Array.from({ length: 100 }, (_, i) => ({ ...person, id: uuid(i + 1) }));
    expect(readActivity({ people, manager: false })).toEqual({ people, manager: false });
    expect(readActivity({ people: [...people, { ...person, id: uuid(101) }], manager: false })).toBeUndefined();
  });

  it('rejects duplicate IDs even when the names differ', () => {
    expect(readActivity({ people: [person, { ...person, name: 'Other' }], manager: false })).toBeUndefined();
  });

  it.each([0, -1, 1.5, TYPING_LIFETIME_MS + 1, '1'])('rejects visibleForMs of %j', visibleForMs => {
    expect(readActivity({ people: [{ ...person, visibleForMs }], manager: true })).toBeUndefined();
  });

  it.each([{ id: 'invalid' }, { name: '  ' }, { name: 'A\nB' }, { name: 'A'.repeat(129) }])(
    'rejects the entire response when one person has invalid fields %j', fields => {
      const people = [person, { ...person, id: uuid(2), ...fields }];
      expect(readActivity({ people, manager: false })).toBeUndefined();
    });

  it('ignores missing or malformed activity', () => {
    expect(readActivity(undefined)).toBeUndefined();
    expect(readActivity({ people: null, manager: false })).toBeUndefined();
    expect(readActivity({ people: [person], manager: 'false' })).toBeUndefined();
  });
});

describe('validPulse', () => {
  const pulse = { clientId: uuid(1), topicCardId: null, typing: true };

  it('accepts a start in general chat and a stop on a card', () => {
    expect(validPulse(pulse)).toBe(true);
    expect(validPulse({ ...pulse, topicCardId: uuid(2), typing: false })).toBe(true);
  });

  it('rejects unexpected fields', () => {
    expect(validPulse({ ...pulse, text: 'draft' })).toBe(false);
  });

  it.each([{ clientId: 'invalid' }, { topicCardId: 'invalid' }, { typing: 'true' }])(
    'rejects invalid pulse fields %j', fields => {
      expect(validPulse({ ...pulse, ...fields })).toBe(false);
    });
});
