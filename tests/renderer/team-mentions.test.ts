import { expect, it } from 'vitest';
import { forManager, insertMention, MANAGER, mentionMatches, mentionParts, mentionQuery, mentions, mentionsManager } from '../../src/renderer/team-mentions';

const jo = { id: '1', name: 'Jo' }, berg = { id: '2', name: 'Jo Berg' }, zoe = { id: '3', name: 'Zoë Müller' };
const people = [jo, berg, zoe];
const marked = (text: string) => mentionParts(text, people).flatMap(part => part.mention ? [part.mention.id] : []);

it('finds the person that is meant, the longest name first', () => {
  expect(marked('@Jo Berg, schaust du? Danke @Jo')).toEqual(['2', '1']);
  expect(marked('@zoë müller und @Manager')).toEqual(['3', 'manager']);
  expect(marked('(@Jo) „@Jo“ @Jo.')).toEqual(['1', '1', '1']);
  expect(mentionParts('Hallo @Jo!', people)).toEqual([{ text: 'Hallo ' }, { text: '@Jo', mention: jo }, { text: '!' }]);
});

it('leaves addresses, longer words and unknown names alone', () => {
  for (const text of ['jo@Jo.example', 'a.@Jo', '@Johanna', '@Jo-Ann', '@Managerin', '@Niemand', '@', '@@Jo', 'ohne'])
    expect(marked(text), text).toEqual([]);
  expect(mentionParts('', people)).toEqual([]);
});

it('tells a person that they are meant, also when somebody else has the same name', () => {
  expect(mentions('Hallo @Jo Berg', berg, people)).toBe(true);
  expect(mentions('Hallo @Jo Berg', jo, people)).toBe(false);
  expect(mentions('Hallo @Jo', { id: '9', name: 'Jo' }, people)).toBe(true);
  expect(mentions('@Manager hilf', { id: '9', name: 'Manager' }, people)).toBe(false);
  expect(mentions('@', { id: '9', name: '' }, people)).toBe(false);
});

it('puts a question for the manager where the team server looks for it', () => {
  expect(forManager('@Manager Was ist dran?')).toBe('@Manager Was ist dran?');
  expect(forManager('@Manager, was ist dran?')).toBe('@Manager was ist dran?');
  expect(forManager('@manager was ist dran?')).toBe('@Manager was ist dran?');
  expect(forManager('Hey @Manager, was ist dran?')).toBe('@Manager Hey Manager, was ist dran?');
  expect(forManager('  Hallo Team ')).toBe('Hallo Team');
  expect(forManager('@Jo frag den Manager')).toBe('@Jo frag den Manager');
  expect(mentionsManager('Der Manager')).toBe(false);
});

it('knows what is being typed after the @', () => {
  expect(mentionQuery('Hallo @Jo', 9)).toEqual({ start: 6, end: 9, text: 'Jo' });
  expect(mentionQuery('@', 1)).toEqual({ start: 0, end: 1, text: '' });
  expect(mentionQuery('Hallo @Jo und mehr', 9)?.text).toBe('Jo');
  for (const [text, caret] of [['mail@jo', 7], ['Hallo', 5], ['@Jo\nneu', 7], ['@ Jo', 4], ['', 0]] as const)
    expect(mentionQuery(text, caret), text).toBeNull();
});

it('offers people by first or last name and closes once the name is complete', () => {
  const all = [MANAGER, ...people];
  expect(mentionMatches('', all)).toEqual(all);
  expect(mentionMatches('mu', all).map(item => item.id)).toEqual(['3']);
  expect(mentionMatches('m', all).map(item => item.id)).toEqual(['manager', '3']);
  expect(mentionMatches('zoe', all).map(item => item.id)).toEqual(['3']);
  expect(mentionMatches('Manager ', all)).toEqual([]);
  expect(mentionMatches('Jo B', all).map(item => item.id)).toEqual(['2']);
});

it('replaces the typed text and leaves the rest of the message alone', () => {
  const at = (text: string, caret: number) => insertMention(text, mentionQuery(text, caret)!, berg);
  expect(at('Hallo @jo', 9)).toEqual({ text: 'Hallo @Jo Berg ', caret: 15 });
  expect(at('Hallo @jo wie geht es?', 9)).toEqual({ text: 'Hallo @Jo Berg wie geht es?', caret: 15 });
});
