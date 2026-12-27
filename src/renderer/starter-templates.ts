import type { StarterKind } from '../shared/starter-pack';
import type { StarterPhrase } from './starter-pack-language';

interface Template {
  /** Of the skill library. */ packs: string[];
  /** Its skills are ticked. */ skills: boolean;
  example: StarterPhrase;
  rules: Record<string, StarterPhrase>;
  /** Each one with its title, its task and the cards that come first. */
  cards: Record<string, readonly [StarterPhrase, StarterPhrase, ...string[]]>;
}

const always = {
  scope: 'Mach nur, was auf der Karte steht. Was dir sonst auffällt, kommt in deinen Bericht.',
  proof: 'Fertig heißt ausprobiert. Schreib am Ende, was du geprüft hast und was offen ist.',
  private: 'Keine Zugangsdaten und keine echten Daten von Personen in Dateien oder Beispielen.',
} as const satisfies Record<string, StarterPhrase>;

/** Agents get at most ten rules, so a template stays well below that. */
export const starterTemplates: Record<StarterKind, Template> = {
  website: { packs: ['website'], skills: true, example: 'Zum Beispiel: eine Seite für unser Café mit Speisekarte',
    rules: { ...always, narrow: 'Jede Seite funktioniert ab 360 Pixel Breite, ohne seitlich zu scrollen.',
      words: 'Keine Platzhaltertexte. Fehlt ein Text, frag danach oder schreib einen echten Vorschlag.',
      access: 'Alles lässt sich mit der Tastatur bedienen, und Bilder haben eine Beschreibung.' },
    cards: {
      pages: ['Seiten und Inhalte festlegen', 'Liste die Seiten auf, die es zum Start braucht. Halte je Seite fest, was Besucher dort erfahren und tun sollen. Das Ergebnis ist eine kurze Übersicht im Projekt.'],
      look: ['Aussehen festlegen', 'Lege Farben, Schrift, Abstände und die wichtigsten Bausteine fest, zum Beispiel Knöpfe und Kopfzeile. Zeig alles auf einer Beispielseite.', 'pages'],
      home: ['Startseite bauen', 'Baue die Startseite nach der Übersicht und im festgelegten Aussehen. Oben steht sofort, worum es geht und was man tun kann.', 'look'],
      contact: ['Kontakt und Pflichtangaben ergänzen', 'Baue die Kontaktseite und Seiten für Impressum und Datenschutz. Die echten Angaben liefert ein Mensch. Was fehlt, steht im Bericht.', 'home'],
      phone: ['Auf dem Handy prüfen', 'Öffne jede Seite in Handy-, Tablet- und Computergröße. Behebe alles, was abgeschnitten ist, sich überlappt oder schwer zu treffen ist.', 'contact'],
      publish: ['Veröffentlichen vorbereiten', 'Prüfe Ladezeit, Seitentitel, Vorschaubild und kaputte Links. Schreib auf, wie die Seite online geht. Veröffentlicht wird erst nach einem Ja.', 'phone'],
    } },
  app: { packs: ['careful-work', 'secure-code'], skills: true, example: 'Zum Beispiel: eine App, die ans Blumengießen erinnert',
    rules: { ...always, packages: 'Neue Pakete nur, wenn es ohne sie nicht vernünftig geht. Begründe jedes im Bericht.',
      tests: 'Zu jeder neuen Funktion und jedem behobenen Fehler gehört ein Test.',
      failures: 'Fehlermeldungen sagen in einfachen Worten, was passiert ist und was man tun kann.' },
    cards: {
      flow: ['Wichtigsten Ablauf festlegen', 'Beschreibe Schritt für Schritt, was jemand mit dem Programm tut, vom Öffnen bis zum Ergebnis. Nur das Wichtigste, der Rest kommt später.'],
      base: ['Grundgerüst anlegen', 'Richte das Projekt so ein, dass es sich mit einem Befehl starten und mit einem Befehl testen lässt. Beide Befehle stehen in der README.', 'flow'],
      build: ['Wichtigsten Ablauf bauen', 'Baue den festgelegten Ablauf einmal ganz durch, auch wenn er noch einfach aussieht. Dazu gehört ein Test.', 'base'],
      save: ['Daten speichern und laden', 'Was jemand eingibt, ist nach einem Neustart noch da. Prüfe auch, was bei einer kaputten oder fehlenden Datei passiert.', 'build'],
      failures: ['Fehler und leere Ansichten verständlich machen', 'Geh den Ablauf mit falschen Eingaben, ohne Internet und ohne Daten durch. Jede Meldung sagt, was man jetzt tun kann.', 'save'],
      release: ['Erste Version vorbereiten', 'Prüfe den ganzen Ablauf auf einem frischen Stand und schreib eine kurze Anleitung. Veröffentlicht wird erst nach einem Ja.', 'failures'],
    } },
  roblox: { packs: ['roblox-dev', 'roblox-game'], skills: true, example: 'Zum Beispiel: ein Spiel, in dem man eine Pizzeria ausbaut',
    rules: { ...always, server: 'Der Server entscheidet über Geld, Gegenstände und Fortschritt. Was vom Spieler kommt, wird immer geprüft.',
      devices: 'Die Oberfläche passt auf Handy, PC und Controller.',
      progress: 'Spielstände speichert nur der Server. Scheitert Laden oder Speichern, geht nichts verloren.',
      toolbox: 'Keine Modelle oder Skripte aus der Toolbox, ohne vorher zu fragen.' },
    cards: {
      core: ['Kern des Spiels festlegen', 'Beschreibe in wenigen Sätzen, was Spieler immer wieder tun, was sie dafür bekommen und warum sie weiterspielen.'],
      map: ['Einfache Testkarte bauen', 'Baue aus einfachen Blöcken eine kleine Karte, auf der sich der Kern des Spiels ausprobieren lässt. Schön wird sie später.', 'core'],
      play: ['Kern des Spiels spielbar machen', 'Baue den Ablauf so, dass man ihn im Testspiel einmal ganz durchspielen kann. Der Server entscheidet über alles, was zählt.', 'map'],
      screen: ['Anzeige für Handy und PC bauen', 'Zeig nur, was man beim Spielen braucht, zum Beispiel Geld oder Ziel. Prüfe die Anzeige in Handy- und PC-Größe und mit Controller.', 'play'],
      save: ['Spielstand speichern', 'Geld und Fortschritt sind beim Wiederkommen noch da. Prüfe auch, was passiert, wenn Laden oder Speichern scheitert.', 'play'],
      together: ['Zu zweit testen', 'Starte das Testspiel mit zwei Spielern und spiele alles einmal durch. Jeder Fehler steht mit den Schritten dorthin im Bericht.', 'screen', 'save'],
    } },
  other: { packs: ['careful-work'], skills: false, example: 'Zum Beispiel: ein Handbuch für neue Mitarbeiter',
    rules: { ...always, ask: 'Ist das Ziel einer Karte unklar, frag nach, bevor du anfängst.' },
    cards: {
      goal: ['Ziel in drei Sätzen festhalten', 'Was soll am Ende da sein, für wen ist es und woran merkt man, dass es gut ist?'],
      known: ['Vorhandenes durchsehen', 'Sieh durch, was im Projekt schon liegt. Schreib kurz auf, was gebraucht wird, was fehlt und was unklar ist.', 'goal'],
      first: ['Ersten kleinen Schritt fertig machen', 'Wähle das kleinste Stück, das schon nützt, und mach es ganz fertig.', 'known'],
      next: ['Ergebnis prüfen und Nächstes planen', 'Vergleiche das Ergebnis mit dem Ziel. Schreib auf, was gut ist, was fehlt und was als Nächstes drankommt.', 'first'],
    } },
};

/** By the name a new board gives its columns. A column of another name keeps to itself. */
export const columnPurposes: Record<string, StarterPhrase> = {
  'to do': 'Geplante Aufgaben. Oben steht, was als Nächstes drankommt.',
  planning: 'Hier wird geklärt, was genau gebaut wird.',
  executing: 'Hier wird gerade gearbeitet.',
  review: 'Das Ergebnis ist da und wartet darauf, dass jemand es ansieht.',
  testing: 'Hier wird ausprobiert, ob alles funktioniert.',
  done: 'Fertig und übernommen.',
};
