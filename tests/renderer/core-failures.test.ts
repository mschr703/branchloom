import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { readOnlyRefusal } from '../../src/main/phase-rules';
import { boardMessages } from '../../src/renderer/board-message-language';
import { cardDiagnostic } from '../../src/renderer/components/card-panel-language';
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
import { prDraftIn } from '../../src/shared/pr-draft-language';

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

it('translates a workflow pause and the prerequisite inside it without changing either card title', () => {
  const wait = 'Karte „$& · Menü öffnen“: Sichere die offenen Änderungen von „Project not found“ und übernimm sie ins Projekt.';
  const versions = languages.map(language => book.message(language, wait));
  expect(versions[0]).toBe(wait);
  expect(versions[1]).toBe('Card “$& · Menü öffnen”: Save the pending changes for “Project not found” and apply them to the project.');
  for (const version of versions.slice(1)) {
    expect(version).toContain('$& · Menü öffnen');
    expect(version).toContain('Project not found');
    expect(version).not.toMatch(/Sichere die offenen|Karte „/);
  }
  expect(coreFailure('en', 'Karte „Total“: Vorgänger „Items“ ist noch nicht fertig. Er braucht ein belegtes Ergebnis oder eine QA-Freigabe.'))
    .toContain('Card “Total”: Prerequisite “Items” is not finished');
  expect(book.message('en', 'Karte „Total“: fatal: bad object HEAD')).toBe('Card “Total”: fatal: bad object HEAD');
});

it('translates split card holds, limits and cycles inside a workflow pause', () => {
  const source = readFileSync(resolve('src/main/run-dependency-query.ts'), 'utf8');
  const reasons = [...source.matchAll(/'(\p{Lu}[^'\n]+\.)'/gu)].map(match => match[1]!);
  const review = 'Die verpflichtende Prüfung der Ausgangskarte muss erhalten bleiben. Prüfe zuerst die Aufteilung.';
  expect(reasons).toContain(review);
  expect(reasons).toContain('Die Aufteilung bildet einen Zyklus. Löse die Rückverbindung auf der Karte oder im Whiteboard.');
  expect(reasons).toContain('Eine Karte kann auch nach der Aufteilung höchstens acht Vorgänger haben.');
  expect(reasons).toContain('Diese Abhängigkeit würde über eine Teilkarte einen Zyklus erzeugen.');
  const wrap = (reason: string) => 'Karte „$& · Menü öffnen“: Vorgänger „Project not found“ – ' + reason;
  for (const reason of reasons) {
    const versions = languages.map(language => book.message(language, reason));
    expect(versions[0]).toBe(reason);
    expect(new Set(versions).size, reason).toBe(languages.length);
    for (const language of languages) {
      const pause = book.message(language, wrap(reason));
      expect(pause).toContain(book.message(language, reason));
      expect(pause).toContain('$& · Menü öffnen');
      expect(pause).toContain('Project not found');
      if (language === 'de') expect(pause).toBe(wrap(reason));
      else expect(pause).not.toMatch(/Karte „|Vorgänger|Ausgangskarte|Teilkarte/);
    }
  }
  expect(book.message('en', wrap(review))).toBe('Card “$& · Menü öffnen”: Prerequisite “Project not found”: The original card still requires a review. Check the split first.');
});

it('translates split card restrictions on new prerequisites and keeps the subcard title', () => {
  const source = readFileSync(resolve('src/main/parallel-runs.ts'), 'utf8');
  const reasons = [...source.matchAll(/throw Error\(`([^`\n]*Teilkarte „\$\{part\.title\}“[^`\n]*)`\)/g)]
    .map(match => match[1]!.replace('${part.title}', 'Menü öffnen'));
  expect(reasons).toHaveLength(2);
  for (const reason of reasons) {
    const versions = languages.map(language => book.message(language, reason));
    expect(versions[0]).toBe(reason);
    expect(new Set(versions).size, reason).toBe(languages.length);
    for (const version of versions) expect(version).toContain('Menü öffnen');
  }
});

it('keeps actionable workflow input checks in all languages, also in a joined historical wait', () => {
  const examples = [
    'Prüfe „Menü“. Nach dem Aufräumen ist der Stand dieser Karte im aktuellen Projekt nicht belegt.',
    'Prüfe die offenen Änderungen im Zielordner der Folgekarte. Sichere sie vor dem ersten Start.',
    'Der Code einer Vorgängerkarte fehlt im Arbeitsordner. Prüfe die Änderungen vor dem Fortsetzen.',
    'Übernimm zuerst die Änderungen der Vorgängerkarten ins Projekt.',
    'Aktualisiere den Arbeitsordner oder die gewählte Basis der Folgekarte auf den gemeinsamen Projektstand.',
    'Prüfe „Menü“. Eine Vorgabe oder die Freigabe einer Quelle hat sich geändert.',
    'Prüfe den aktuellen Abschluss von „Menü“. Öffne die Vorgängerkarte und prüfe Änderungen, offene Fragen und den letzten Lauf.',
    'Schließe zuerst den offenen Ablauf von „Menü“ ab, bevor du die Ergebnisse gemeinsam übernimmst.',
    'Prüfe den letzten Lauf und den Worktree dieser Karte vor dem manuellen Abschluss erneut.',
    'Prüfe die offenen Änderungen. Sichere sie unter „Änderungen“ mit „Diese Karte vormerken“, bevor du bestätigst.',
    'Der gesicherte Stand lässt sich dem letzten Lauf nicht eindeutig zuordnen. Prüfe die Änderungen erneut.',
    'Der gesicherte Stand lässt sich dem letzten Lauf nicht eindeutig zuordnen. Prüfe die Änderungen und übernimm diese Karte bei Bedarf einzeln ins Projekt.',
    'Öffne „Menü“. Prüfe den Worktree und übernimm seine Änderungen ins Projekt, bevor du fortfährst.',
    'Prüfe die Zuordnung zum Worktree der Vorgängerkarte „Menü“ erneut.',
    'Der gesicherte Abschluss einer Vorgängerkarte fehlt im Projekt. Prüfe den übernommenen Stand.',
    'Aktualisiere die gewählte Basis der Folgekarte auf den gemeinsamen Projektstand.',
    'Karte „Menü“ wartet auf die aktuelle Wireframe-Freigabe.',
    'Prüfe den Stand der Vorgängerkarten.',
    'Das Programm für „Menü“ fehlt. Prüfe unter „Agenten“ den Programmpfad und versuche es erneut.',
    'Das Profil „Menü“ ist deaktiviert. Prüfe die Auswahl unter „Agenten“.',
  ];
  for (const example of examples) {
    const versions = languages.map(language => book.message(language, example));
    expect(versions[0]).toBe(example);
    expect(new Set(versions).size, example).toBe(5);
    if (example.includes('Menü')) for (const line of versions) expect(line).toContain('Menü');
  }
  const both = book.message('en', 'Karte „Sum“: ' + examples[3] + ' Karte „Orders“: ' + examples[0]);
  expect(both).toContain('Card “Sum”: Apply the changes');
  expect(both).toContain('Card “Orders”: Review “Menü”.');
});

it('knows every reason why a work round does not start or go on', () => {
  const source = ['workflow-round', 'workflow-round-review'].map(name => readFileSync(resolve('src/main', `${name}.ts`), 'utf8')).join('\n')
    .replace("' + card.title + '", 'Menü');
  const reasons = [...source.matchAll(/'(\p{Lu}[^'\n]+\.)'/gu)].map(match => match[1]!);
  expect(reasons).toContain('Die Git-Basis hat sich geändert oder ist nicht lesbar. Prüfe den Projektstand und plane die Arbeitsrunde neu.');
  expect(reasons).toContain('Prüfe zuerst die Profilzuordnung für „Menü“.');
  expect(reasons.filter(reason => new Set(languages.map(language => book.message(language, reason))).size < languages.length)).toEqual([]);
  expect(book.message('en', 'Prüfe zuerst die Profilzuordnung für „Menü“.')).toBe('First check which profile is assigned to “Menü”.');
});

it('says in every language why a card gets no folder of its own', () => {
  const source = ['git-long-paths', 'git-worktree', 'worktree-space'].map(name => readFileSync(resolve('src/main', `${name}.ts`), 'utf8')).join('\n');
  const reasons = [...source.matchAll(/Error\('([^'\n]+\.)'\)/g)].map(match => match[1]!);
  const space = 'Zu wenig freier Speicher für eine eigene Arbeitskopie mit Reserve. Gib Speicher frei oder wähle weniger Dateien.';
  expect(reasons).toContain(space);
  expect(reasons).toContain('Git kann einen langen Windows-Pfad nicht lesen. Kürze den Ordnernamen oder prüfe die Git-Einstellung für lange Pfade.');
  expect(reasons.filter(reason => new Set(languages.map(language => book.message(language, reason))).size < languages.length)).toEqual([]);
  expect(coreFailure('en', space)).toBe('There is not enough free disk space for a separate working copy with a reserve. Free up space or choose fewer files.');
  const folder = 'Git kann den Ordner „tmp/first run“ nicht lesen. Prüfe seine Zugriffsrechte und die Länge des Pfads.';
  const said = languages.map(language => book.message(language, new Error(folder)));
  expect(new Set(said).size).toBe(languages.length);
  expect(said.filter(text => !text.includes('tmp/first run'))).toEqual([]);
});

it('says in every language why a card does not start or its result is not taken over', () => {
  const files = ['agent-handoff', 'card-reference-lock', 'git-delete-check', 'queue-outlook-worker', 'result-batch', 'result-batch-worker', 'result-trial', 'result-turn', 'run-source-access', 'start-package', 'start-waits',
    'studio-writer', 'trial-app', 'trial-process', 'usage-reserve', 'workflow-card-review', 'workflow-manual-review', 'workflow-plan-dependencies', 'workflow-plan-end',
    'workflow-round-results', 'workflow-round-trial'];
  const reasons = files.flatMap(name => [...readFileSync(resolve('src/main', `${name}.ts`), 'utf8').matchAll(/(?:Error\(|const \w+ = )'(\p{Lu}[^'\n]+\.)'/gu)].map(match => match[1]!));
  expect(reasons).toContain('Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.');
  expect(reasons).toContain('Der gemeinsame Test ist fehlgeschlagen. Keine Änderungen übernommen.');
  const examples = [
    'Git konnte den gemeinsamen Stand nicht sicher prüfen (merge-tree).', 'Der gemeinsame Test „npm run test:e2e“ ist fehlgeschlagen. Keine Änderungen übernommen.',
    'Die Skills für diesen Auftrag haben sich geändert oder sind nicht mehr lesbar. Prüfe den Auftrag erneut.', 'Die Vorgaben haben sich geändert. Starte die Karte neu.',
    'Für diesen Lauf gibt es kein gespeichertes Codex-Gespräch. Wähle das Gespräch selbst aus.', 'Diese Karte wartet bereits auf einen freien Platz. Prüfe den Start in der Karte.',
    'Der Agent hat keinen Zugriff auf Roblox Studio. Prüfe die Agentenwahl oder schalte Studio für diese Karte aus.',
    'Das Spiel oder die Studio-Freigabe hat sich geändert. Prüfe das Ziel auf der Karte vor dem Start.',
    'Die Skriptfreigabe oder der Arbeitsordner hat sich geändert. Prüfe die Git-Vorgaben des Projekts.', 'Die Bilder dieser Aufgabe haben sich geändert. Prüfe den Auftrag erneut.',
    'Für die gewählten Dateien ist eine eigene Arbeitskopie nötig. Starte die Karte in einem eigenen Ordner.', 'Dieses Modell oder diese Stufe geht hier nicht.',
    'Das Claude-Code-Profil darf das Gespräch der Karte nicht vorgeben. Entferne „--resume“ unter „Agenten“.',
    'Lege zwei getrennte Abläufe an. Prüfe zuerst „Menü“ und übernimm das Ergebnis ins Projekt. Erst dann kann „Speichern“ mit eigener Prüfung darauf aufbauen.',
    'Der Projektstil hat sich geändert. Prüfe den Auftrag und starte einen neuen Lauf.', 'Der Platz für die Verknüpfung ist belegt. Prüfe den Eintrag im Kartenordner und verschiebe ihn vor dem nächsten Versuch.',
    '„node_modules“ enthält ein eigenes Git-Repository. Der Arbeitsordner ist noch nicht fertig. Prüfe die Auswahl in den Git-Vorgaben des Projekts und starte die Karte dann noch einmal.',
    // Here the German interface was the one with a sentence in another language.
    'Resolve the open question on this card before automatic integration.', 'A linked project source is unavailable. Review the card context before automatic integration.',
    'A related project source changed during this run. Check the current interface before automatic integration.',
    'A decision, rule or source permission changed or could not be verified. Check the current requirement with the agent or start a new run before integrating.',
    'A team decision, rule or source permission changed or could not be verified. Start a new run with the current requirements.',
    'An earlier integration folder is still being removed.', 'Klärt zuerst die gemeinsame Entscheidung für diese Karten.',
  ];
  expect([...new Set([...reasons, ...examples])].filter(reason => new Set(languages.map(language => book.message(language, reason))).size < languages.length)).toEqual([]);
  expect(coreFailure('de', 'Resolve the open question on this card before automatic integration.')).toBe('Kläre zuerst die offene Rückfrage an dieser Karte. Erst danach ist die automatische Übernahme möglich.');
});

it('says in every language what the comparison of a card with the project found', () => {
  const [comparison, cleanup] = readFileSync(resolve('src/main/git-worktree.ts'), 'utf8').split('export function previewCardWorktreeCleanup');
  const found = (source: string) => [...source.matchAll(/blockers\.push\(['`]([^'`\n]+\.)['`]\)/g)].flatMap(([, reason]) => [...new Set(['Ziel-Checkout', 'Worktree'].map(label => reason!.replace('${label}', label)))]);
  const reasons = [...found(comparison!), 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben.'];
  expect(reasons).toHaveLength(10);
  expect(reasons).toContain('Git verwendet Ersatzobjekte. Prüfe die Projekthistorie vor der Übernahme.');
  expect(reasons).toContain('Im Worktree läuft bereits ein Git-Vorgang.');
  const alike = (say: (language: typeof languages[number], reason: string) => string) => (reason: string) => new Set(languages.map(language => say(language, reason))).size < languages.length;
  // In the bar for taking over a result, on the card and in the draft of a pull request.
  expect(reasons.filter(alike((language, reason) => book.message(language, reason)))).toEqual([]);
  expect([...reasons, ...found(cleanup!)].filter(alike(cardDiagnostic))).toEqual([]);
  expect(reasons.filter(alike((language, reason) => prDraftIn(language).report(reason)))).toEqual([]);
  // Several of them stand in one line there.
  expect(coreFailure('en', 'Worktree hat nicht committete Änderungen. Keine neuen Commits im Worktree.')).toBe('The worktree has uncommitted changes. There are no new commits in the worktree.');
});

it('says in every language what keeps a card or a column from starting', () => {
  const reasons = ['Vorgänger „Menü“ – Ein manueller Schritt im Ablauf ist noch offen.', 'Auf der Vorgängerkarte läuft noch eine Aufgabe.', readOnlyRefusal('Menü')];
  for (const reason of reasons) {
    const versions = languages.map(language => book.message(language, reason));
    expect(versions[0]).toBe(reason);
    expect(new Set(versions).size, reason).toBe(5);
    for (const version of versions) expect(version.includes('Menü')).toBe(reason.includes('Menü'));
    for (const version of versions.slice(1)) expect(version).not.toMatch(/Vorgänger|Schritt|Aufgabe|Spalte/);
  }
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
