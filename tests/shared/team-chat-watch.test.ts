import { expect, it } from 'vitest';
import { chatWatchOrder, lookText, orderText, type TeamFindingKind } from '../../src/shared/team-chat-watch';

it('hears an order to look again and again, in the words people use for it', () => {
  expect(chatWatchOrder('Schau alle 3 Stunden nach, ob alles richtig gelaufen ist')).toEqual({ everyHours: 3, rest: '' });
  expect(chatWatchOrder('@Manager guck jede paar Stunden drauf')).toEqual({ everyHours: 3, rest: '' });
  expect(chatWatchOrder('@Manager, check the board every day')).toEqual({ everyHours: 24, rest: '' });
  expect(chatWatchOrder('Prüf bitte stündlich, ob etwas hängt!')).toEqual({ everyHours: 1, rest: '' });
});

it('hears that it should stop, also when the hours are named again', () => {
  for (const text of ['Schau nicht mehr alle 3 Stunden nach', 'Hör auf, regelmäßig nachzuschauen', '@Manager du musst nicht mehr regelmäßig nachschauen.', 'Stop checking every 3 hours', 'Please stop looking regularly'])
    expect(chatWatchOrder(text), text).toEqual({ everyHours: null, rest: '' });
});

it('leaves everything else to the manager', () => {
  for (const text of ['Der Automat soll alle 3 Stunden neue Ware bekommen.', 'Schau mal auf die Karte Preise', 'Wie oft schaust du regelmäßig nach?', 'Bau eine Prüfung ein, die alle 3 Stunden läuft', '', 'Danke!'])
    expect(chatWatchOrder(text), text).toBeNull();
});

it('keeps another wish in the same message, but not what belongs to the order', () => {
  expect(chatWatchOrder('Der Automat soll den Preis anzeigen. Und schau alle 3 Stunden nach, ob alles läuft.')).toEqual({ everyHours: 3, rest: 'Der Automat soll den Preis anzeigen.' });
  expect(chatWatchOrder('Schau alle 6 Stunden nach. Wenn etwas nicht passt, sag Bescheid.')).toEqual({ everyHours: 6, rest: '' });
});

const counts = (more: Partial<Record<TeamFindingKind, number>>) => ({ failed: 0, silent: 0, needs: 0, done: 0, ready: 0, ...more });

it('says in one sentence what it found, most urgent first', () => {
  expect(lookText('de', counts({ done: 2, failed: 1, needs: 1 }), false)).toBe('Ich habe nachgeschaut: 1 ohne Ergebnis beendet, 1 wartet auf euch, 2 fertig.');
  expect(lookText('de', counts({ silent: 2, needs: 3, ready: 1 }), false)).toBe('Ich habe nachgeschaut: 2 melden sich nicht mehr, 3 warten auf euch, 1 kann jetzt starten.');
  expect(lookText('de', counts({ done: 9 }), true)).toBe('Ich habe nachgeschaut: 9 fertig. Hier stehen die wichtigsten:');
  expect(lookText('en', counts({ done: 1, silent: 1 }), false)).toBe('I had a look: 1 no longer reports, 1 finished.');
});

it('speaks every language of the app', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    for (const kind of ['failed', 'silent', 'needs', 'done', 'ready'] as const) expect(lookText(language, counts({ [kind]: 5 }), false), `${language} ${kind}`).toMatch(/5/);
    expect(orderText(language, 3)).toMatch(/3/);
    expect(new Set([orderText(language, 1), orderText(language, 3), orderText(language, 24), orderText(language, null), orderText(language, 'refused')]).size).toBe(5);
  }
  expect(orderText('de', 3)).toBe('Ich schaue ab jetzt alle 3 Stunden nach und schreibe hier, was fertig oder gescheitert ist und was auf euch wartet. Von selbst starte oder ändere ich dabei nichts.');
});
