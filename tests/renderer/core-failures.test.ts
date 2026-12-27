import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { boardMessages } from '../../src/renderer/board-message-language';
import { queueMessages } from '../../src/renderer/components/queue-message-language';
import { conversationMessages } from '../../src/renderer/conversation-failures';
import { coreFailures } from '../../src/renderer/core-failures';
import { deviceMessages } from '../../src/renderer/device-failures';
import { studioMessages } from '../../src/renderer/components/studio-message-language';
import { coreFailure, phraseBook } from '../../src/renderer/phrase-book';
import { startMessages } from '../../src/renderer/start-message-language';
import { toolMessages } from '../../src/renderer/tool-message-language';
import { teamWhiteboardMessages } from '../../src/renderer/team-whiteboard-message-language';
import { whiteboardMessages } from '../../src/renderer/whiteboard-message-language';

const book = phraseBook({ Karte: ['Card', 'Carte', '卡片', 'Карточка'] } as const);
const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;
const values = (text: string) => [...text.matchAll(/\{(\d)\}/g)].map(match => match[1]).sort().join();

it('says an English failure in every language and leaves the English one alone', () => {
  const said = languages.map(language => book.message(language, new Error("Error invoking remote method 'studio:prepareIntegration': Error: Card is not in the integration queue.")));
  expect(said).toEqual(['Die Karte steht nicht in der Integrationsliste.', 'Card is not in the integration queue.', 'La carte n’est pas dans la liste d’intégration.', '该卡片不在集成列表中。', 'Карточки нет в списке интеграции.']);
});

it('says a German failure in every language, whichever view it surfaces in', () => {
  const reason = 'Spaltenname existiert in diesem Projekt bereits.';
  const said = languages.map(language => book.message(language, new Error(`Error invoking remote method 'studio:createColumn': Error: ${reason}`)));
  expect(said).toEqual([reason, 'A column with this name already exists in this project.', 'Une colonne de ce projet porte déjà ce nom.', '此项目中已有同名列。', 'В этом проекте уже есть столбец с таким названием.']);
  expect(languages.map(language => coreFailure(language, reason))).toEqual(said);
  // What a card reports can also end up in the banner above the board.
  expect(coreFailure('en', 'Auf dieser Karte läuft bereits ein Agent.')).toBe('An agent is already running on this card.');
  expect(coreFailure('en', 'Den Basisbranch „main“ gibt es nicht mehr. Bitte in den Git-Vorgaben des Projekts neu wählen.')).toBe('The base branch “main” no longer exists. Choose another one in the Git defaults of the project.');
});

it('reports a stale project preview even when the branch itself has not changed', () => {
  const reason = 'Der Projektstand hat sich seit der Vorschau geändert. Bitte erneut prüfen.';
  expect(languages.map(language => coreFailure(language, reason))).toEqual([
    reason, 'The project has changed since the preview. Check it again.',
    'Le projet a changé depuis l’aperçu. Vérifiez-le de nouveau.',
    '预览后项目发生了更改。请重新检查。', 'Проект изменился после предпросмотра. Проверьте его ещё раз.',
  ]);
});

it('names the field that is too long', () => {
  expect(book.message('de', 'Card title must be 1-200 characters')).toBe('Der Kartentitel muss 1 bis 200 Zeichen lang sein.');
  expect(book.message('fr', 'Next step must be a single line of at most 240 characters')).toBe('La prochaine étape doit tenir sur une ligne de 240 caractères au maximum.');
});

it('keeps names inside a failure and everything it does not know', () => {
  expect(book.message('de', 'The source commit has no npm script named test:e2e.')).toBe('Der Commit der Karte enthält kein npm-Skript namens test:e2e.');
  expect(book.message('ru', 'Integration worktree: fatal: bad object HEAD')).toBe('Рабочее дерево интеграции: fatal: bad object HEAD');
  for (const language of languages) expect(book.message(language, 'fatal: bad object HEAD')).toBe('fatal: bad object HEAD');
  expect(book.message('de', 'toString')).toBe('toString');
});

it('says several reports in a row, as long as it knows every one of them', () => {
  const pause = 'Gerät meldete offline. Lauf und mögliche Änderungen prüfen; nach Rückkehr nur bewusst fortsetzen.';
  expect(coreFailure('en', pause)).toBe('The device went offline. Check the run and possible changes. Once the network is back, continue the queue yourself.');
  expect(coreFailure('zh-CN', pause)).toBe('设备已离线。请检查运行情况和可能的更改。网络恢复后，请自行继续队列。');
  expect(coreFailure('en', 'Gerät meldete offline. Tomaten gießen.')).toBeUndefined();
});

it('says the report inside a report, but never a name in quotes', () => {
  const refusal = 'Workflow-Start fehlgeschlagen: Project not found';
  expect(coreFailure('de', refusal)).toBe(`Workflow-Start fehlgeschlagen: ${coreFailure('de', 'Project not found')}`);
  expect(coreFailure('en', 'Workflow-Start fehlgeschlagen: Archivierte Karte zuerst wiederherstellen.')).toBe(`The workflow could not start: ${coreFailure('en', 'Archivierte Karte zuerst wiederherstellen.')}`);
  expect(coreFailure('de', refusal)).not.toContain('not found');
  expect(coreFailure('en', '„Project not found“ ist abgeschaltet. Schalte das Profil ein oder wähle ein anderes.')).toBe('“Project not found” is switched off. Switch the profile on or choose another one.');
  expect(coreFailure('en', 'Workflow wartet auf eine ausdrückliche Schrittfreigabe.')).toBe('The workflow is waiting for a step to be approved.');
});

it('translates the known parts of a joined message', () => {
  expect(book.message('de', 'The card is archived. · fatal: bad object HEAD')).toBe('Die Karte ist archiviert. · fatal: bad object HEAD');
});

it('has the same values in every language and no wording left behind', () => {
  const broken = Object.entries(coreFailures).flatMap(([english, [de, fr, zh, ru]]) => [
    ...[de, fr, zh, ru].filter(text => values(text) !== values(english) || !text.trim() || text !== text.trim() || text === english),
    ...[fr, zh, ru].filter(text => /[äöüßÄÖÜ„]/.test(text)),
    ...[zh].filter(text => !/\p{Script=Han}/u.test(text)), ...[ru].filter(text => !/\p{Script=Cyrillic}/u.test(text)),
  ]);
  expect(broken).toEqual([]);
});

it('only knows failures the main process still reports', () => {
  const written = ['src/main', 'src/shared'].flatMap(folder => readdirSync(resolve(folder)).filter(name => name.endsWith('.ts'))
    .map(name => readFileSync(resolve(folder, name), 'utf8'))).concat(readFileSync(resolve('src/renderer/project-chat-canvas.ts'), 'utf8')).join('\n');
  // `Bitte ${chosen ? 'an der Karte' : 'im Projekt'} neu wählen.` is two sentences.
  const source = written + ['$1', '$2'].map(choice => written.replace(/\$\{[^${}?]+ \? '([^']*)' : '([^']*)'\}/g, choice)).join('\n');
  // `${label} must be 1-${max} characters` is put together from the name of the field and the rule.
  const reported = (piece: string) => {
    const [, field, rule] = /^([A-Z][a-z]+(?: [a-z]+)?)( (?:must be |exceeds |is required).*)$/.exec(piece) ?? [];
    // `„${path}“ ${problems[problem]}` names the file in front of the problem.
    // `Invalid ${label}` ends with the name of the field.
    const label = /^Invalid (.+)$/.exec(piece)?.[1];
    return source.includes(piece) || !!label && source.includes(`'${label}'`) && source.includes('`Invalid ${label}`') || piece.startsWith('“ ') && ['\'', '`'].some(quote => source.includes(quote + piece.slice(2))) || !!field && source.includes(`'${field}'`) && source.includes(`}${rule}`);
  };
  // Sentences with several endings, and one that starts with a constant.
  const assembled: Record<string, string> = {
    '„{0}“ wurde nach {1} Minuten beendet.': '`nach ${LIMIT_MINUTES} Minuten beendet`', '„{0}“ wurde von dir beendet.': "'von dir beendet'",
    '„{0}“ wurde beendet, weil Branchloom schließt.': "'beendet, weil Branchloom schließt'",
    'Der Befehl „{0}“ ist fehlgeschlagen (Code {1}).': '“ ist fehlgeschlagen${code === null ? \'\' : ` (Code ${code})`}.\\n',
    'Der Befehl „{0}“ ist fehlgeschlagen (Code {1}).\n{2}': '“ ist fehlgeschlagen${code === null ? \'\' : ` (Code ${code})`}.\\n',
    'In Roblox Studio arbeitet gerade „{0}“.': '`In Roblox Studio arbeitet gerade ${this.run?.title ? `„${this.run.title}“`',
    'In Roblox Studio arbeitet gerade eine andere Karte.': "“` : 'eine andere Karte'}.`",
    ...Object.fromEntries([1000, 4000].map(limit => [`Enter 1–${limit} characters without control characters.`, '`Enter 1–${limit} characters without control characters.`'])),
    'Together the waiting messages exceed 4000 characters. Take them back and shorten them.': '`Together the waiting messages exceed ${CARD_TALK_LIMIT} characters. Take them back and shorten them.`',
    'Obergrenze dieses Geräts erreicht: {0} von {1} Plätzen belegt.': "DEVICE_FULL = 'Obergrenze dieses Geräts erreicht'",
    ...Object.fromEntries(['Codex', 'Claude Code'].map(program => [`${program} hat sein Nutzungslimit erreicht.`, '`${program} hat sein Nutzungslimit erreicht. `'])),
  };
  const gone = [...Object.keys(coreFailures), ...Object.keys(boardMessages), ...Object.keys(queueMessages), ...Object.keys(startMessages), ...Object.keys(toolMessages), ...Object.keys(conversationMessages), ...Object.keys(whiteboardMessages), ...Object.keys(teamWhiteboardMessages), ...Object.keys(deviceMessages), ...Object.keys(studioMessages)].filter(wording => assembled[wording] ? !source.includes(assembled[wording]) : !wording.split(/\{\d\}/).every(reported));
  expect(gone).toEqual([]);
});
