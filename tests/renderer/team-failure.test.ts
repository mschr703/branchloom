import { expect, it } from 'vitest';
import { teamFailure } from '../../src/renderer/team-failure';

const wrapped = (message: string) => Error(`Error invoking remote method 'teamBoard': Error: ${message}`);

it.each([
  ['Coordinator is unavailable.', 'Der Teamserver ist gerade nicht erreichbar.'],
  ['Hosted team: Coordinator is unavailable.', 'Der Teamserver ist gerade nicht erreichbar. Prüfe deine Internetverbindung.$'],
  ['Coordinator request failed (HTTP 503).', 'Der Teamserver ist gerade nicht erreichbar.'],
  ['Team access was revoked or is unavailable.', 'Dein Teamzugang ist nicht mehr gültig.'],
  ['Team action is not permitted', 'Dafür hast du in diesem Projekt kein Recht.'],
  ['Team account changed before the request was sent.', 'Das Teamkonto auf diesem Gerät hat gewechselt.'],
  ['This team workspace is not saved on this device.', 'Dieser Teamzugang ist auf diesem Gerät nicht gespeichert.'],
  ['Card changed. Reload before applying this team action.', 'Die Karte wurde inzwischen geändert.'],
  ['Team card is unavailable.', 'Diese Karte ist im Team nicht mehr verfügbar.'],
  ['Coordinator returned an invalid team board.', 'Der Teamserver hat unerwartet geantwortet.'],
  ['Coordinator request failed (HTTP 404).', 'Der Teamserver hat die Anfrage nicht angenommen \\(HTTP 404\\)\\.'],
  ['Team data changed. Reload before retrying.', 'Die Teamdaten haben sich inzwischen geändert.'],
  ['Team agent worker is unavailable.', 'Der Teamserver ist gerade nicht bereit'],
  ['Selected team manager CLI is unavailable or failed. Check its login and model.', 'Der Agent des Team-Managers hat nicht geantwortet.'],
  ['Team manager is already preparing a brief.', 'Der Team-Manager schreibt schon eine Zusammenfassung.'],
  ['Team manager returned an invalid answer. Try again.', 'Die Antwort des Team-Managers war nicht brauchbar.'],
  ['A team manager reply is already running for this project.', 'Der Team-Manager beantwortet in diesem Projekt gerade eine andere Frage.'],
  ['Daily team manager reply limit reached for this member.', 'Du hast dem Team-Manager in den letzten 24 Stunden schon 20 Fragen gestellt.'],
  ['The team manager reply limit is reached.', 'In diesem Projekt sind schon 500 Antworten'],
  ['Model request contains sensitive content.', 'In der Frage, im Gespräch oder auf einer Karte stehen vermutlich Zugangsdaten.'],
  ['Team card already uses this agent.', 'Für diese Karte gilt diese Wahl schon.'],
  ['Team card has an active agent run. Finish it before choosing its agent.', 'An dieser Karte arbeitet gerade ein Agent.'],
  ['The fixed agent of this team card is not released on the host device.', 'Der feste Agent dieser Karte ist auf dem Gerät des Team-Owners'],
  ['Mutation ID was already used for another card agent.', 'Diese Änderung wurde schon für eine andere Wahl verwendet.'],
  ['This team server cannot fix an agent for a card yet.', 'Dieser Teamserver kennt den festen Agenten'],
  ['A team member has reserved this card for a run on their device.', 'Ein Teammitglied hat diese Karte'],
  ['Team card planning is locked by an active run.', 'An dieser Karte arbeitet gerade ein Agent.'],
  ['Team card change is unavailable.', 'Diesen Vorschlag gibt es nicht mehr.'],
  ['Team card change was already decided.', 'Über diesen Vorschlag wurde schon entschieden.'],
  ['Too many pending team card changes.', 'Für diese Karte warten schon zu viele Vorschläge.'],
  ['Team card change contains sensitive content.', 'Der Text enthält vermutlich Zugangsdaten.'],
  ['The proposing member no longer has planning rights.', 'Wer das vorgeschlagen hat, hat hier kein Planungsrecht mehr.'],
  ['Choose an enabled Codex CLI or Claude Code agent for the team manager.', 'Für die Zusammenfassung braucht der Team-Manager einen eingeschalteten Agenten mit Codex oder Claude Code.'],
])('explains "%s"', (message, start) => {
  expect(teamFailure(wrapped(message), 'de')).toMatch(new RegExp('^' + start));
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
    expect(teamFailure(wrapped(message), language)).not.toBe(teamFailure(wrapped(message), 'de'));
    expect(teamFailure(wrapped(message), language)).not.toContain('Coordinator');
  }
});

it('keeps the number of a refused request in every language, so that support can name it', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    expect(teamFailure(wrapped('Coordinator request failed (HTTP 409).'), language)).toMatch(/[(（]HTTP 409[)）]/);
    expect(teamFailure(wrapped('Coordinator request failed (HTTP 409).'), language)).not.toContain('{0}');
  }
});

it('keeps an unknown reason readable instead of hiding it', () => {
  expect(teamFailure(wrapped('Der Ordner fehlt.'), 'de')).toBe('Der Ordner fehlt.');
  // An uncertain result is more than an outage. Its own wording must survive.
  expect(teamFailure(wrapped('Coordinator is unavailable. The member result receipt remains uncertain.'), 'de'))
    .toBe('Coordinator is unavailable. The member result receipt remains uncertain.');
});

it('says what to do when the device that hosts the team is off, but not after an answer of the server', () => {
  const owner = { de: 'Gerät des Team-Owners', en: 'team owner’s device', fr: 'appareil du propriétaire', 'zh-CN': '团队所有者的设备', ru: 'устройстве владельца' };
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    expect(teamFailure(wrapped('Coordinator is unavailable.'), language)).toContain(owner[language]);
    expect(teamFailure(wrapped('Coordinator is unavailable.'), language)).toContain('Branchloom');
    expect(teamFailure(wrapped('Coordinator request failed (HTTP 503).'), language)).not.toContain('Branchloom');
  }
});
