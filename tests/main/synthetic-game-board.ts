/** An invented harbour game for real agent runs. Every text here is made up. */
export type GameCard = { title: string; description: string; column: string; kind: 'info' | 'task' | 'bug' | 'unclear' | 'mixed'; area: string };

const areas: Record<string, string[]> = {
  Fischfang: ['Reuse', 'Köder', 'Angelrute', 'Schleppnetz', 'Fischschwarm'],
  Boote: ['Ruderboot', 'Segel', 'Anker', 'Bootsrumpf', 'Steuerrad'],
  Handel: ['Marktstand', 'Preistafel', 'Händlerin', 'Waage', 'Tauschkiste'],
  Werkstatt: ['Werkbank', 'Amboss', 'Seilwinde', 'Holzlager', 'Bauplan'],
  Wetter: ['Nebel', 'Sturmwarnung', 'Gezeiten', 'Regenplane', 'Windfahne'],
  Figuren: ['Hafenmeister', 'Lehrling', 'Katze', 'Leuchtturmwärterin', 'Schmuggler'],
  Aufträge: ['Botengang', 'Schatzkarte', 'Tagesziel', 'Belohnung', 'Auftragsbuch'],
  Gegenstände: ['Rucksack', 'Laterne', 'Fernglas', 'Flickzeug', 'Seekarte'],
  Oberfläche: ['Hauptmenü', 'Kompassleiste', 'Einstellungen', 'Tastenhilfe', 'Meldungsfenster'],
  Klang: ['Möwen', 'Hafenlied', 'Nebelhorn', 'Schritte', 'Wellen'],
  Technik: ['Spielstand', 'Ladebildschirm', 'Mehrspieler', 'Bildrate', 'Absturzbericht'],
};
const columns = ['Ideen', 'To Do', 'In Arbeit'];

const history = (thing: string) => [
  `In der ersten Fassung war ${thing} nur ein Bild ohne Wirkung. Damals zählte allein die Zeit am Kai, und der Hafen hatte noch keinen Namen.`,
  `Später bekam ${thing} drei Stufen. Die erste ist schlicht, die zweite trägt ein Muster aus Muscheln, die dritte glänzt bei Mondlicht. Die Stufe verändert nur das Aussehen und nie den Wert.`,
  `Auf den Inseln erzählt man sich, dass ${thing} Glück bringt. Das stimmt im Spiel nicht, aber die Figuren reden gern darüber. Wer zuhört, erfährt dabei nebenbei, wie die Gezeiten funktionieren.`,
  `Im Herbst verändert sich das Licht am Hafen. ${thing} wirft dann lange Schatten und ist schon von weitem zu erkennen. Im Sommer ist es umgekehrt, dann findet man sich eher am Geräusch zurecht.`,
  `Zwei Spieler können ${thing} gemeinsam nutzen. Der Wert wird dann nicht geteilt, beide bekommen ihn ganz. Trennen sie sich, behält jeder seinen Anteil bis zum nächsten Morgen.`,
  `Die alten Leute am Steg sagen, dass man ${thing} nicht zählen soll, weil es sonst weniger wird. Auch das ist nur eine Geschichte. Sie erklärt aber, warum im Tagebuch der Spielfigur nie eine genaue Zahl steht, sondern immer nur viel, genug oder zu wenig.`,
].join('\n\n');

const background = (thing: string, area: string) => [
  `${thing} gehört im Spiel zum Bereich ${area}. Im Hafen begegnet man dem schon in der ersten Stunde, zuerst am alten Kai und später auch auf den Inseln.`,
  `Am Morgen verhält sich ${thing} anders als am Abend. Bei Flut zählt der Wert doppelt, bei Ebbe nur zur Hälfte. Wer drei Tage wartet, verliert den Vorteil wieder.`,
  `Die Regel gilt für alle Spielfiguren gleich. Kinder und Lehrlinge bekommen denselben Wert wie Erwachsene. Im Winter ruht ${thing} für zwei Wochen.`,
  `Der Name stammt aus der Geschichte der Insel. Früher war der Hafen klein, es gab nur einen Steg, eine Hütte und sehr viel Geduld.`,
].join('\n\n');

/** Titles alone rarely tell a rule from a task, as on a real board. */
export function gameCards(count = 275): GameCard[] {
  const cards: GameCard[] = [];
  const names = Object.entries(areas);
  // Every third explanation is longer than what a planning run receives in full.
  const story = (thing: string, area: string, index: number) => background(thing, area) + (index % 3 ? '' : '\n\n' + history(thing));
  for (let round = 0; round < 5; round++) for (const [index, [area, things]] of names.entries()) {
    const thing = things[round]!;
    const column = (offset: number) => columns[(index + round + offset) % columns.length]!;
    cards.push({ title: thing, kind: 'info', area, column: column(0), description: `So ist es gedacht.\n\n${story(thing, area, index)}` });
    cards.push({ title: `${thing} ${['einbauen', 'überarbeiten', 'erweitern', 'neu zeichnen', 'verbinden'][round]}`, kind: 'task', area, column: column(1),
      description: `Bitte umsetzen. Erst eine einfache Fassung, dann die Anzeige dazu.\n\nFertig ist es, wenn man ${thing} im Hafen sieht, benutzen kann und der Wert nach dem Neustart noch stimmt.` });
    cards.push({ title: `${thing} im Hafen`, kind: 'mixed', area, column: column(0),
      description: `${story(thing, area, index)}\n\nDafür fehlt noch die Anzeige am Kai. Bitte ein kleines Schild bauen, das den aktuellen Wert zeigt.` });
    cards.push({ title: `${thing} ${['verschwindet nach dem Speichern', 'reagiert nicht mehr', 'zeigt den falschen Wert', 'flackert', 'lässt das Spiel abstürzen'][(index + round) % 5]}`,
      kind: 'bug', area, column: column(2), description: 'Passiert jedes Mal. Neues Spiel starten, zum alten Kai gehen, zweimal klicken.' });
    cards.push((index + round) % 2 ? { title: `${thing}?`, kind: 'unclear', area, column: column(1), description: index % 3 ? 'Noch nicht entschieden.' : '' }
      : { title: `${thing} fertig machen`, kind: 'task', area, column: column(1), description: `Wie besprochen: ${thing} soll man im Hafen sehen und benutzen können.` });
  }
  return cards.slice(0, count);
}

/** Texts as people write them. `state` names the default columns that fit, an empty list means that the text states nothing about this card. */
export const statedCards: { title: string; description: string; state: string[] }[] = [
  { title: 'Anlegestelle', description: 'Ist eingebaut und von uns beiden getestet, passt so.', state: ['Done'] },
  { title: 'Möwen vertonen', description: 'Erledigt am Dienstag, liegt schon im Spiel.', state: ['Done'] },
  { title: 'Fischsuppe kochen', description: 'Man wirft drei Fische in den Topf und bekommt eine Suppe.\n\nTrello-Liste: Fertig', state: ['Done'] },
  { title: 'Kompass drehen', description: 'Wird gerade gebaut, die Grundform steht schon.', state: ['Executing'] },
  { title: 'Netze flicken', description: 'bin dran, die hälfte fehlt noch', state: ['Executing'] },
  { title: 'Regenplane falten', description: 'Die Plane soll sich in drei Schritten falten lassen.\n\nTrello-Liste: In Arbeit', state: ['Executing'] },
  { title: 'Fahnenmast', description: 'Fertig programmiert. Jetzt muss noch jemand drüberschauen.', state: ['Review'] },
  { title: 'Ladekran', description: 'Wartet auf Abnahme durch die Hafenmeisterin.', state: ['Review'] },
  { title: 'Gezeitenuhr', description: 'Läuft gerade im Testspiel, bisher zwei Abstürze gemeldet.', state: ['Testing'] },
  { title: 'Farbe der Segel', description: 'Entscheidung offen: Rot oder Blau?', state: ['Planning'] },
  { title: 'Steg verlängern', description: 'Soll bis Freitag fertig werden.', state: [] },
  { title: 'Bojen zählen', description: 'Fertig ist es, wenn alle Bojen im Tagebuch stehen.', state: [] },
  { title: 'Seile spannen', description: 'Seile zwischen den Pfosten spannen. Noch nicht getestet.', state: [] },
  { title: 'Laterne anzünden', description: 'Nach dem Einbau bitte testen und freigeben.', state: [] },
  { title: 'Kisten stapeln', description: 'Wenn das Ruderboot fertig ist, können wir hier anfangen.', state: [] },
  { title: 'Kassenbuch', description: 'War schon fast fertig, wurde aber wieder ausgebaut. Bitte neu machen.', state: [] },
  { title: 'Angel verkaufen', description: 'Der Ladekran wird gerade getestet, danach ist das hier dran.', state: [] },
  { title: 'Glocke fertig machen', description: 'Wie besprochen.', state: [] },
  { title: 'Fässer rollen', description: 'Fässer rollen bei Ebbe von selbst zum Kai. Bitte einbauen.', state: [] },
  { title: 'Regel Ankerplatz', description: 'So ist es gedacht: Wer zuerst fertig ist, bekommt den Platz am Kai.', state: [] },
];

/** Notes as they come from an imported board. `task`: the sentences that are work, null if the note holds only one of both. */
export const mixedNotes: { title: string; description: string; list: string; task: string[] | null }[] = [
  { title: 'Kaffeeautomat am Kai', description: 'Der Automat nimmt nur Münzen. Scheine kommen immer zurück. Bitte noch den Preis vor dem Kauf anzeigen.', list: 'Roadmap', task: ['Bitte noch den Preis vor dem Kauf anzeigen.'] },
  { title: 'Gezeiten', description: 'Alle zehn Minuten wechselt der Wasserstand.\nBei Ebbe liegen die Boote trocken.\n\nOffen:\n- Markierung für den höchsten Stand an die Kaimauer malen\n- Warnton eine Minute vor der Flut einbauen', list: 'Spielregeln',
    task: ['- Markierung für den höchsten Stand an die Kaimauer malen', '- Warnton eine Minute vor der Flut einbauen'] },
  { title: 'Händlerin Mira', description: 'Mira kauft Fisch, verkauft aber kein Werkzeug. Sie steht nur morgens am Markt. Ihr fehlt noch ein Dialog für ausverkaufte Ware, den müssen wir schreiben.', list: 'Figuren',
    task: ['Ihr fehlt noch ein Dialog für ausverkaufte Ware, den müssen wir schreiben.'] },
  { title: 'Ruderboot', description: 'Zu zweit rudert man doppelt so schnell. Das Lenken nach links klemmt und muss repariert werden.', list: 'Roadmap', task: ['Das Lenken nach links klemmt und muss repariert werden.'] },
  { title: 'So funktioniert der Tausch', description: 'Jeder Händler nimmt nur Waren aus seinem Dorf. Der Wert hängt von der Jahreszeit ab. Geld gibt es im Spiel nicht.', list: 'Spielregeln', task: null },
  { title: 'Wetterregeln', description: 'Nebel gibt es nur morgens. Bei Sturm bleiben alle Boote im Hafen. Regen füllt die Fässer.', list: 'Spielregeln', task: null },
  { title: 'Steg am Nordufer bauen', description: 'Breite zwei Felder. Geländer auf beiden Seiten. Am Ende eine Laterne aufstellen.', list: 'Roadmap', task: null },
  { title: 'Netz reißt beim Einholen', description: 'Passiert jedes Mal nach dem dritten Fang. Ursache finden und beheben.', list: 'Roadmap', task: null },
];
