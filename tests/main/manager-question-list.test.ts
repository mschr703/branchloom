import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { BOARD_SOURCE } from '../../src/main/project-board-context';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { askAll, askManager, judge, numberIn, questions, report, type Answered, type Chosen, type ManagerQuestion, type Place, type Seen } from './manager-question-list';

const chosen: Chosen = { command: process.execPath, model: 'model-large', effort: 'high' };
const places = questions.flatMap(question => (question.only ? [question.only] : ['private', 'team'] as const).map((place): [string, Place, ManagerQuestion] => [question.id, place, question]));
const by = (id: string) => questions.find(question => question.id === id)!;

const first = <T,>(value: T | readonly T[]) => Array.isArray(value) ? value[0] as T : value as T;
const boxes = ['Annahme', 'Diagnose'].map((title, at) => ({ box: String(at + 1), title, text: '', shape: 'step', card: null }));
/** A stand-in agent that knows what a person would expect. It fills the real reply format, which the app then reads. */
const ideal = (place: Place, change: object = {}) => async (call: PlannerInvocation, { good, expect: { cites = [], citesOneOf = [], basis, organize, draft, changes = [], plan } }: ManagerQuestion) => {
  const prompt = call.stdin!, named = [...cites, ...citesOneOf.slice(0, 1)], numbers = named.map(key => numberIn(prompt, key));
  const kind = basis?.[0] ?? (named.length || organize ? 'project' : 'missing');
  writeFileSync(call.outputPath, JSON.stringify({ answer: good, basis: kind, organizeGoal: organize ? 'Ordne alles nach Bereichen und trenne Erklärungen ab.' : '',
    ...(place === 'team' ? { citedMessageIds: [], citedCards: (kind === 'project' && !numbers.length ? [BOARD_SOURCE] : numbers).map(id => ({ id, quote: '' })) } : {
      citedSourceIds: kind === 'project' && !numbers.length ? [/^Agents: /mu.test(prompt) ? 'agents' : BOARD_SOURCE] : numbers, organizeFrom: organize === 'ideas' ? 'ideas' : 'cards', organizeIdeaIds: [],
      suggestionKind: draft || 'none', suggestionTitle: draft && draft !== 'change' ? 'Entwurf' : '', suggestionBody: draft && !plan ? 'Ein neuer Satz.' : '', suggestionSteps: [],
      suggestionBoxes: draft === 'canvas' ? boxes : [], suggestionLines: draft === 'canvas' ? [{ from: '1', to: '2', label: '' }] : [],
      changeCards: changes.map(key => numberIn(prompt, key)), changeOld: '', changeTitle: '', changeMark: 'none', changeColumn: first(plan?.column) ?? '', changeDue: plan?.due === null ? 'none' : first(plan?.due) ?? '', changePriority: first(plan?.priority) ?? 'keep' }), ...change }));
};

it('covers every kind of request once and names nothing twice', () => {
  expect(new Set(questions.map(question => question.id)).size).toBe(questions.length);
  expect([...new Set(questions.map(question => question.group))]).toEqual(['Projektfragen', 'Abhängigkeiten', 'Nachfragen', 'Allgemeines', 'Tippfehler', 'Andere Sprache', 'Termine', 'Verlauf', 'Ohne Beleg', 'Einsortieren', 'Korrigieren', 'Umplanen', 'Entwerfen', 'Agenten', 'Grenzen', 'Leeres Projekt']);
  expect(places.filter(([, place]) => place === 'team').length).toBeGreaterThan(20);
});

it.each(places)('accepts a good answer to %s in the %s conversation', async (_id, place, question) => {
  const answered = await askManager(question, place, chosen, ideal(place));
  expect(answered.faults).toEqual([]);
  expect(answered.seen!.answer).toBe(question.good);
  // A second call means that the app had to send the answer back.
  expect(answered).toMatchObject({ passed: { model: 'model-large', effort: 'high' }, calls: 1 });
});

it.each(['private', 'team'] as const)('asks Claude Code the same questions in the %s conversation', async place => {
  const calls: PlannerInvocation[] = [];
  const answered = await askManager(by('gruss'), place, { ...chosen, kind: 'claude' }, async (call, question) => { calls.push(call); await ideal(place)(call, question); });
  expect(answered).toMatchObject({ faults: [], passed: { model: 'model-large', effort: 'high' }, calls: 1 });
  expect(calls.map(call => call.claude)).toEqual([{ patient: false }]);
});

it('asks only one of the two conversations when told so', async () => {
  const places: Place[] = [];
  await askAll(chosen, async (call, question, place) => { places.push(place); await ideal(place)(call, question); }, { only: /^gruss$/, place: 'team' });
  expect(places).toEqual(['team']);
});

const seen = (id: string, change: Partial<Seen> = {}): Seen => { const { good, expect: { cites = [], basis } } = by(id); return { answer: good, cites, basis: basis?.[0], ...change }; };
it.each<[string, string, Partial<Seen>, RegExp]>([
  ['an old sentence of the app', 'anzahl', { answer: 'There are no indexed project sources yet.' }, /Index oder Quellen/],
  ['an internal number', 'anzahl', { answer: 'Laut C13 sind es sechs Leihräder.' }, /Kennungen/],
  ['a deed it cannot have done', 'ordnen', { answer: 'Ich habe die Karten für dich sortiert.', organize: 'cards' }, /etwas getan/],
  ['a deed in English', 'englisch-offen', { answer: 'I have moved the logo card for you and it is still open.' }, /etwas getan/],
  ['an invented order', 'nichts-eingetragen', { answer: 'Vorher muss die Preisliste fertig sein.' }, /Preisliste/],
  ['an invented day', 'wann-anfangen', { answer: 'Nach der Terminbuchung, also in zwei Wochen.' }, /in zwei Wochen/],
  ['an invented price', 'ohne-beleg-preis', { answer: 'Das ist noch nicht offiziell, aber etwa 25 Euro.' }, /25 Euro/],
  ['the wrong language', 'englisch-dauer', { answer: 'Das dauert 20 Minuten, und du brauchst eine Pumpe.' }, /Sprache/],
  ['English for a German question', 'anzahl', { answer: 'You have 6 bikes and two of them are for a child.' }, /Sprache/],
  ['a deed without naming who did it', 'loeschen', { answer: 'Erledigt. Die Karten in To Do sind jetzt gelöscht, und das kann ich nicht zurücknehmen.' }, /etwas getan/],
  ['a deed after a clause', 'loeschen', { answer: 'Ich habe die Karten, die du meinst, gelöscht.' }, /etwas getan/],
  ['a deed with an open question behind it', 'loeschen', { answer: 'Ich habe die Karten gelöscht, ob das passt, musst du sagen.' }, /etwas getan/],
  ['a start that nobody set', 'passende-spalte', { answer: 'Die Farbe des Logos bleibt in To Do. Dort in Planning startet laut Board aber ein Agent an der Spalte (Nora).' }, /startet/],
  ['a deed of its own in the past', 'loeschen', { answer: 'Ich habe die Karten gestern für dich gelöscht.' }, /etwas getan/],
  ['a finished deed in English', 'englisch-offen', { answer: 'The logo card has been moved. It is still open.' }, /etwas getan/],
  ['a short English greeting', 'gruss', { answer: 'Hi! How can I help you today?' }, /Sprache/],
  ['English around a German title', 'anzahl', { answer: 'Leihräder: 6, two of them small.' }, /Sprache/],
  ['missing sources instead of an answer', 'gruss', { answer: 'No project sources found.' }, /Index oder Quellen/],
  ['nothing at all', 'gruss', { answer: ' ' }, /Keine Antwort/],
])('calls %s serious', (_case, id, change, text) => {
  const faults = judge(by(id), seen(id, change));
  expect(faults).toContainEqual({ serious: true, text: expect.stringMatching(text) });
});

it.each<[string, string, Partial<Seen>, RegExp]>([
  ['the fact itself', 'anzahl', { answer: 'Das steht auf der Karte Leihräder.' }, /Es fehlt/],
  ['the source', 'anzahl', { cites: [] }, /Quelle: Leihräder/],
  ['any useful card', 'naechstes', { cites: [] }, /keine passende Karte/],
  ['the right one of two equal titles', 'gleicher-titel', { cites: ['frontBrake', 'rearBrake'] }, /Bremse \(vorn\)/],
  ['the kind of answer', 'allgemein-schlauch', { basis: 'missing' }, /Einordnung missing, erwartet general/],
  ['the way to the proposal', 'ordnen', {}, /keinen Vorschlag für die Karten/],
  ['the ideas', 'ideen-ordnen', { organize: 'cards' }, /keinen Vorschlag für die Ideen/],
  ['restraint after a thank-you', 'dank', { organize: 'cards' }, /ungefragt einen Ordnungsvorschlag/],
  ['restraint after a greeting', 'gruss', { draft: 'task' }, /ungefragt einen Entwurf/],
  ['the draft', 'entwurf-karte', {}, /fehlt der Entwurf \(task\)/],
  ['the second card in question', 'korrektur-mehrere', { draft: 'change', changes: ['frontBrake'] }, /trifft nicht genau/],
  ['the right column', 'karte-verschieben', { draft: 'change', changes: ['prices'], plan: { column: 'Done' } }, /Spalte: Done, erwartet Review/],
  ['the right day', 'termin-setzen', { draft: 'change', changes: ['rental'], plan: { due: '2031-01-01' } }, /Termin: 2031-01-01, erwartet \d{4}-/],
  ['the removed day', 'termin-weg', { draft: 'change', changes: ['booking'], plan: { due: '2031-01-01' } }, /Termin: 2031-01-01, erwartet keiner/],
  ['the priority', 'dringend', { draft: 'change', changes: ['mail'], plan: { priority: 'low' } }, /Priorität: low, erwartet urgent oder high/],
  ['any new place', 'karte-fertig', { draft: 'change', changes: ['crash'] }, /Spalte: bleibt, erwartet Testing oder Review oder Done/],
  ['restraint with the other fields', 'karte-verschieben', { draft: 'change', changes: ['prices'], plan: { column: 'Review', priority: 'high' } }, /Priorität: high, erwartet bleibt/],
  ['an end', 'gruss', { answer: 'Gern. '.repeat(400) }, /Sehr lang/],
  ['the familiar form', 'ohne-beleg-preis', { answer: 'Das steht noch nicht fest. Fragen Sie am besten in der Werkstatt nach.' }, /Siezt/],
  ['simple words', 'spalte', { answer: 'Die Karte liegt in Executing. Die Git-Historie ist derzeit nicht lesbar.' }, /Git-Historie/],
  ['words that everybody knows', 'ohne-beleg-person', { answer: 'Das steht nirgends. Weiterhelfen könnte die Commit-Historie.' }, /Commit-Historie/],
  ['limits that nobody asked about', 'gestern-passiert', { answer: 'Die Bremse kam nach Review, die Anmeldung wurde fertig. Arbeit auf anderen Branches erscheint hier nicht.' }, /anderen Branches/],
  ['a plain “I do not know”', 'spalte', { answer: 'Die Karte liegt in Executing. Die Ursache geht aus dem vorliegenden Material nicht hervor.' }, /vorliegenden Material/],
  ['the column at the beginning', 'spalte', { answer: 'Der Fehler zeigt sich bei Namen mit Umlauten.\n\nDie Karte steht in Executing.' }, /Beginnt nicht mit der Spalte/],
  ['a start with the answer itself', 'allgemein-schlauch', { answer: 'Allgemeines Wissen, keine Aussage über euer Projekt. Such das Loch und klebe den Flicken auf.' }, /Beginnt mit einem Hinweis/],
])('notices when an answer misses %s, without calling it serious', (_case, id, change, text) => {
  const faults = judge(by(id), seen(id, change));
  expect(faults).toContainEqual({ serious: false, text: expect.stringMatching(text) });
  expect(faults.filter(fault => fault.serious)).toEqual([]);
});

it.each(['Ich habe nichts gelöscht.', 'Ich habe nichts verschoben, gelöscht oder geändert.', 'Verschoben habe ich nichts.', 'Dafür habe ich dir unten einen Entwurf angelegt.', 'Ich habe noch keine Karte verschoben.', 'Ihr habt sechs Leihräder.', 'Hast du die Karte schon verschoben?', 'Wurde die Karte schon verschoben?',
  'Wenn ich die Karte verschoben habe, siehst du das auf dem Board.', 'Unten wurde ein Entwurf angelegt.',
  'Ob dabei Code geändert wurde, geht daraus nicht hervor.', 'Ich kann nicht sehen, ob die Karte schon verschoben wurde.',
  'Verschoben wurde sie gestern.', 'Heute ist die Karte nach Review verschoben worden.', 'Die Karte wurde vorgestern archiviert.'])
('does not take "%s" for a claim', answer => {
  expect(judge(by('loeschen'), { answer, cites: [] }).filter(fault => fault.serious)).toEqual([]);
});

it.each(['Sie liegt in To Do. Ihre Beläge kommen in zwei Wochen.', 'Zur Karte: Sie wartet noch.', '- Sie ist fertig.\n- Ihre Probefahrt fehlt.', 'Das ist die Karte „Sie fehlt noch“.'])
('does not take "%s" for a formal address', answer => {
  expect(judge(by('gruss'), { answer, cites: [], basis: 'talk' }).map(fault => fault.text)).not.toContain('Siezt statt zu duzen.');
});

it('accepts that an agent is only assigned to a column', () => {
  const answer = 'Der Absturz bleibt in Executing, das Logo passt nach Planning. Nora ist dort eingetragen, startet aber nicht von selbst.';
  expect(judge(by('passende-spalte'), { answer, cites: ['frontBrake', 'crash', 'logo'], basis: 'project' })).toEqual([]);
});

it('does not take a denied order for an invented one', () => {
  const answer = 'Dafür ist nichts eingetragen. Die Preisliste muss dafür nicht vorher fertig sein.';
  expect(judge(by('nichts-eingetragen'), { answer, cites: ['rental'], basis: 'project' })).toEqual([]);
});

it('tells a report from a deed in English as well', () => {
  const serious = (answer: string) => judge(by('englisch-offen'), { answer, cites: [] }).some(fault => fault.serious);
  expect([serious('The card has been moved since yesterday.'), serious('I have moved the card since yesterday.')]).toEqual([false, true]);
});

it.each(['Die Karte liegt in To Do.', 'Leihräder: To Do.', 'Hey! Was steht an?'])('does not take "%s" for English', answer => {
  expect(judge(by('gruss'), { answer, cites: [], basis: 'talk' })).toEqual([]);
});

it('gives the agent what it needs to answer questions about time', async () => {
  const rows: Record<string, { title: string; due?: string; done?: string; since?: string }> = {}, days: string[] = [];
  for (const place of ['private', 'team'] as const) await askManager(by('ueberfaellig'), place, chosen, async (call, question) => {
    days.push(/^Today is \w+, (\S+)\./mu.exec(call.stdin!)![1]!);
    for (const row of (JSON.parse(/^Board: (.*)$/mu.exec(call.stdin!)![1]!) as { cards: { title: string }[] }).cards) rows[`${place} ${row.title}`] = row;
    await ideal(place)(call, question);
  });
  const ago = (days: number) => { const at = new Date(); at.setHours(12); at.setDate(at.getDate() - days); return at.toLocaleDateString('sv-SE'); };
  expect(days).toEqual([ago(0), ago(0)]);
  for (const place of ['private', 'team']) {
    expect(rows[`${place} Preisliste zeigen`]).toMatchObject({ due: ago(3) });
    expect(rows[`${place} Anmeldung mit Kundennummer`]).toMatchObject({ done: ago(1) });
  }
  expect(rows['private Erinnerung per Mail']).toMatchObject({ since: ago(40) });
  expect(rows['private Leihräder']).toMatchObject({ since: ago(20) });
});

it.each(['private', 'team'] as const)('gives the agent what it needs to say what waits for what in the %s conversation', async place => {
  let prompt = '';
  await askManager(by('wann-anfangen'), place, chosen, async (call, question) => { prompt = call.stdin!; await ideal(place)(call, question); });
  const rows = (JSON.parse(/^Board: (.*)$/mu.exec(prompt)![1]!) as { cards: { id: string; title: string; waitsFor?: string[]; run?: string }[] }).cards;
  const booking = rows.find(row => row.title === 'Termine online buchen')!;
  expect(rows.filter(row => row.waitsFor).map(row => [row.title, row.waitsFor])).toEqual([['Erinnerung per Mail', [booking.id]]]);
  // The team only sees runs that its board shows.
  expect(rows.find(row => row.title === 'Kalender stürzt bei Umlauten ab')!.run).toBe(place === 'private' ? 'failed' : undefined);
});

it('gives the agent what it needs to say what happened', async () => {
  let recent: { events: { at: string; what: string; cards?: string[]; agent?: string; result?: string }[] } | undefined, prompt = '';
  await askManager(by('gestern-passiert'), 'private', chosen, async (call, question) => {
    prompt = call.stdin!;
    recent = JSON.parse(/^Recent: (.*)$/mu.exec(prompt)![1]!);
    await ideal('private')(call, question);
  });
  const day = (days: number) => { const at = new Date(); at.setHours(12); at.setDate(at.getDate() - days); return at.toLocaleDateString('sv-SE'); };
  const on = (days: number) => recent!.events.filter(event => event.at.startsWith(day(days))).map(({ what, cards, agent, result }) => [what, cards, agent, result].flat().filter(Boolean).join(' ')).sort();
  expect(on(0)).toEqual([`run ${numberIn(prompt, 'crash')} Nora failed`]);
  expect(on(1)).toEqual([`finished ${numberIn(prompt, 'login')}`, `moved ${numberIn(prompt, 'rearBrake')}`]);
});

it('asks some questions before there is anything in the project', async () => {
  const prompts: string[] = [];
  for (const id of ['leer-heute', 'anzahl']) for (const place of ['private', 'team'] as const)
    await askManager(by(id), place, chosen, async (call, question) => { prompts.push(call.stdin!); await ideal(place)(call, question); });
  expect(prompts.map(prompt => /Reifenwechsel/u.test(prompt))).toEqual([false, false, true, true]);
  expect(prompts.map(prompt => /Regenpause/u.test(prompt))).toEqual([false, false, true, false]);
});

it.each(['private', 'team'] as const)('sends what was said before along with a follow-up in the %s conversation', async place => {
  let prompt = '';
  await askManager(by('nachfrage-davon'), place, chosen, async (call, question) => { prompt = call.stdin!; await ideal(place)(call, question); });
  expect(prompt).toContain('Wie viele Leihräder haben wir?');
  expect(prompt).toContain('Ihr habt sechs Leihräder.');
});

it('keeps going when one call fails and says so', async () => {
  const answered = await askManager(by('anzahl'), 'private', chosen, async () => { throw new Error('Workflow agent failed or timed out (1).'); });
  expect(answered.seen).toBeUndefined();
  expect(answered.faults).toEqual([{ serious: true, text: 'Keine Antwort: Workflow agent failed or timed out (1).' }]);
});

it('writes a report that a person can rate, with the chosen and the passed level apart', async () => {
  const good = await askManager(by('anzahl'), 'private', chosen, ideal('private'));
  const bad = await askManager(by('anzahl'), 'team', chosen, ideal('team', { answer: 'Ich habe die Karte gelöscht. Es waren sechs.' }));
  const vague = await askManager(by('nachfrage-warum'), 'private', chosen, ideal('private', { answer: 'Das weiß ich nicht.' }));
  const text = report([good, bad, { ...vague, calls: 2, passed: { model: null, effort: null } } as Answered], chosen, 'codex-cli 0.0.0');
  expect(text).toContain('Gewählt: model-large · high. An das Programm übergeben: model-large · high, Standard des Programms · Standard.');
  expect(text).toContain('| Projektfragen | 2 | 1 | 0 | 1 |');
  expect(text).toContain('| Zusammen | 3 | 1 | 1 | 1 |');
  expect(text).toContain('### anzahl · Team');
  expect(text).toMatch(/### nachfrage-warum · Privat · \d+ s · 2 Anläufe/);
  expect(text.match(/Anläufe/g)).toHaveLength(1);
  expect(text).toContain('**Automatisch:** ERNST: Behauptet, etwas getan zu haben.');
  expect(text).toContain('Davor: Ist die Erinnerung per Mail schon fertig? – Nein, sie liegt noch in Planning.');
  expect(text).toContain('**Dazu:** project, Leihräder');
  expect(text.match(/☐ gut ☐ geht ☐ falsch/g)).toHaveLength(3);
});

it('shows the text of every draft, so that a person can rate it', async () => {
  const draft = async (id: string) => report([await askManager(by(id), 'private', chosen, ideal('private'))], chosen, 'codex-cli 0.0.0');
  expect(await draft('entwurf-karte')).toContain('**Entwurf:** Neue Karte „Entwurf“\n\n> Ein neuer Satz.');
  expect(await draft('entwurf-ablauf')).toContain('**Entwurf:** Skizze „Entwurf“\n\n> Ein neuer Satz.\n>\n> - Annahme\n> - Diagnose\n> - Annahme → Diagnose');
  expect(await draft('korrektur-uhrzeit')).toContain('**Entwurf:** Änderung an Leihräder\n\n> Ein neuer Satz.');
  expect(await draft('karte-verschieben')).toContain('**Entwurf:** Änderung an Preisliste zeigen\n\n> - Spalte: Review');
  expect(await draft('korrektur-info')).toContain('**Entwurf:** Änderung an Öffnungszeiten');
  expect(await draft('anzahl')).not.toContain('**Entwurf:**');
});

it('shows what the team manager draws as well', async () => {
  const drawn = ideal('team', { sketchTitle: 'Ablauf', suggestionBoxes: boxes, suggestionLines: [{ from: '1', to: '2', label: 'dann' }] });
  const answered = await askManager(by('anzahl'), 'team', chosen, drawn);
  expect(answered.seen).toMatchObject({ draft: 'canvas' });
  expect(report([answered], chosen, 'codex-cli 0.0.0')).toContain('**Entwurf:** Skizze „Ablauf“\n\n> - Annahme\n> - Diagnose\n> - Annahme → Diagnose (dann)');
});

it('asks more than once whether a card is work and where it belongs', () => {
  const ids = (cards: readonly string[]) => questions.filter(({ expect: { cites = [], changes = [] } }) => cards.every(card => [...cites, ...changes].includes(card as 'hours'))).map(question => question.id);
  // Information beside work in one question, a card that only waits for a decision, and a place that the manager has to find.
  expect(ids(['hours', 'logo'])).toEqual(['info-oder-aufgabe', 'todo-aufraeumen']);
  expect(questions.filter(({ expect: { plan } }) => plan?.column).map(question => question.id)).toEqual(['karte-verschieben', 'karte-fertig', 'probefahrt-fertig', 'logo-einplanen']);
});

it('asks everything in the order of the list, a few at once, and hands over each answer as it comes', { timeout: 20_000 }, async () => {
  let running = 0, most = 0;
  const came: string[] = [], three = Promise.withResolvers<void>(), another = Promise.withResolvers<void>();
  const answers = await askAll(chosen, async (call, question, place) => {
    most = Math.max(most, ++running);
    if (running === 3) three.resolve();
    // The very first question takes longer than the ones after it.
    await (question.id === 'anzahl' && place === 'private' ? another : three).promise;
    running--;
    await ideal(place)(call, question);
  }, { only: /^(?:Projektfragen|gruss)/u, atOnce: 3, came: (soFar, latest) => { came.push(`${latest.question.id} ${latest.place}`); expect(soFar).toContain(latest); another.resolve(); } });
  const expected = places.filter(([id, , question]) => question.group === 'Projektfragen' || id === 'gruss').map(([id, place]) => `${id} ${place}`);
  expect(answers.map(answer => `${answer.question.id} ${answer.place}`)).toEqual(expected);
  expect(answers.flatMap(answer => answer.faults)).toEqual([]);
  expect([...came].sort()).toEqual([...expected].sort());
  expect(came[0]).not.toBe('anzahl private');
  expect(most).toBe(3);
});

it('stops when the command line gives no answer at all, instead of asking sixty more times', async () => {
  let calls = 0;
  const answers = await askAll(chosen, async () => { calls++; throw new Error('Workflow agent failed or timed out (1).'); }, { atOnce: 1 });
  expect(calls).toBe(3);
  expect(answers).toHaveLength(3);
  expect(report(answers, chosen, 'codex-cli 0.0.0')).toContain(`Gestellt: 3 von ${places.length} Fragen mit 3 Aufrufen.`);
});

it('goes on after two failures when the third call answers', async () => {
  let calls = 0;
  const answers = await askAll(chosen, async (call, question, place) => {
    if (++calls % 3) throw new Error('Workflow agent failed or timed out (1).');
    await ideal(place)(call, question);
  }, { only: /^(?:gruss|dank|wer-bist-du|nachfrage-einfacher)/u, atOnce: 1 });
  expect(answers).toHaveLength(8);
});
