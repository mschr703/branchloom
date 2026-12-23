import { describe, expect, it } from 'vitest';
import { coreFailure, shownFailure } from '../../src/renderer/phrase-book';

const all = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;

/** Reports of the main process as they reach a view. Values in them have to stay. */
const english: [string, ...string[]][] = [
  // Joining and connecting a team
  ['Coordinator address is invalid.'],
  ['Coordinator address must be HTTPS, local 127.0.0.1, or a Tailscale IPv4 address with a port.', 'HTTPS', '127.0.0.1', 'Tailscale'],
  ['Coordinator rejected the invitation (HTTP 410).', 'HTTP 410'],
  ['Pending team invitation could not be read.'],
  ['Pending team invitation could not be decrypted.'],
  ['Another team invitation is pending.'],
  ['Hosted owner address or access key is invalid.'],
  ['Owner access key was rejected.'],
  ['Coordinator did not confirm a hosted owner account.'],
  ['Saved team connections could not be read.'],
  ['Saved team connections could not be decrypted.'],
  ['Protected team credential storage is unavailable.'],
  ['Too many saved team connections.'],
  // The protected key of this device
  ['Windows team key protection could not start.', 'Windows'],
  ['Windows team key protection timed out.', 'Windows'],
  ['Windows team key protection failed.', 'Windows'],
  ['Protected team key could not be read.'],
  ['Protected team key is invalid.'],
  ['Protected team data is invalid.'],
  // A team on the device of its owner
  ['This project already belongs to a team workspace.'],
  ['This device does not hold the team workspace owner credential.'],
  ['Saved team host credential does not match this workspace.'],
  ['Team workspace owner credential does not match this workspace.'],
  ['Local team workspace owner credential is unavailable.'],
  ['Enable Tailscale team access before inviting a peer.', 'Tailscale'],
  ['Check Tailscale team access before inviting a peer.', 'Tailscale'],
  ['Tailscale team access activation was cancelled.', 'Tailscale'],
  ['No trusted system certificates are available for the LAN proxy.'],
  ['Enter a valid HTTPS address for the local network proxy.', 'HTTPS'],
  ['Use HTTPS on a private LAN IPv4 address, without a path or credentials.', 'HTTPS', 'IPv4'],
  ['The local network proxy did not reach this coordinator.'],
  ['The local network proxy returned an invalid coordinator marker.'],
  ['The local network proxy points to another coordinator.'],
  ['Could not verify the local HTTPS proxy. Check its certificate, address and connection.', 'HTTPS'],
  // Runs and results of a member
  ['Choose an absolute local checkout path.'],
  ['Team agreement changed.'],
  ['Missing local CLI.', 'CLI'],
  ['The coordinator did not confirm this member run.'],
  ['Member run Git base is unavailable locally.', 'Git'],
  ['Could not inspect local member changes.'],
  ['This member cannot share that result from this device.'],
  ['Member result bundle does not match its approved manifest.'],
  ['Member result manifest is too large.'],
  ['Member result upload status is uncertain. Check this transfer ID before retrying the same package.'],
  ['Team result sharing was revoked or denied.'],
  ['Member result transfer conflicts with an existing transfer or changed run.'],
  ['Coordinator rejected the member result (HTTP 422).', 'HTTP 422'],
  ['Coordinator receipt request failed (HTTP 503).', 'HTTP 503'],
  ['Coordinator is unavailable. The member result receipt remains uncertain.'],
];

const german: [string, ...string[]][] = [
  // Changes of a card
  ['Git-Diff konnte nicht gelesen werden: fatal: bad object 4f1c', 'fatal: bad object 4f1c'],
  ['Diff enthält einen nicht unterstützten Dateipfad. Bitte direkt in Git prüfen.', 'Git'],
  ['Diff enthält mehr als 60 Dateien. Bitte direkt in Git prüfen.', '60'],
  ['Diff enthält mehr als 1.200 Zeilen. Bitte direkt in Git prüfen.', 'Git'],
  ['Diff ist für die erste Review-Vorschau zu groß (maximal 256 KiB). Bitte direkt in Git prüfen.', '256'],
  ['Der Diff hat sich seit der Vorschau geändert. Bitte neu laden.'],
  ['Dieser Vergleich ist unbekannt.'],
  ['Gemeinsamer Git-Ausgangspunkt nicht gefunden. Bitte direkt in Git prüfen.', 'Git'],
  ['Für diese Karte gibt es keinen Git-Worktree.', 'Git'],
  ['Diese Datei ist nicht Teil des Vergleichs.'],
  ['Zu viele Review-Kommentare für diese Karte.'],
  ['Review-Kommentar ist ungültig.'],
  ['Diese Diff-Zeile ist nicht mehr vorhanden. Bitte neu laden.'],
  ['Maximal 200 Review-Kommentare pro Karte.', '200'],
  ['Review-Kommentar gehört nicht zu diesem aktiven Projekt.'],
  ['Ein Programm benutzt noch C:\\Garden\\card-7. Bitte beende es und versuch es dann noch einmal.', 'C:\\Garden\\card-7'],
  // Previews and drafts
  ['Setze zuerst die flüchtige Theme-Vorschau zurück.'],
  ['Diese Projektvorschau ist nicht mehr live.'],
  ['Die statische Projektvorschau konnte nicht geöffnet werden.'],
  ['Design-Vorschau ist nicht verfügbar.'],
  ['Die Vorschau wurde zwischenzeitlich geschlossen.'],
  ['Design-Inspektion erlaubt nur localhost, 127.0.0.1 oder [::1].', 'localhost', '127.0.0.1', '[::1]'],
  ['Der Wireframe-Agent lieferte keinen Entwurf.'],
  ['Der Wireframe-Agent lieferte keine passende Anzahl an Elementen.'],
  ['Bausteinname muss 1 bis 80 Zeichen enthalten.', '1', '80'],
  // Planning, knowledge and starting
  ['Der Vorschlag hat mehr als 500 Review-Zeilen. Bitte kleiner planen.', '500'],
  ['Die Reproduktionsschritte sind zu lang.'],
  ['Das Team-Memory ist nicht mehr aktuell. Bitte die Absprache vor dem Start prüfen.'],
  ['Wähle für den Kartenvergleich die Quelle „Aufgabe“ und lasse das Suchfeld leer.'],
  ['Das Branchloom-Paket ist unvollständig. Bitte entpacke die Anwendung erneut.', 'Branchloom'],
];

describe.each([['en', english], ['de', german]] as const)('reports that come in %s only', (own, reports) => {
  it.each(reports)('%s', (report, ...values) => {
    for (const language of all) {
      const shown = shownFailure(language, new Error(`Error invoking remote method 'studio:any': Error: ${report}`));
      if (language === own) expect(shown).toBe(report); else expect(shown, language).not.toBe(report);
      for (const value of values) expect(shown, language).toContain(value);
      if (language === 'zh-CN') expect(shown).toMatch(/\p{Script=Han}/u);
      if (language === 'ru') expect(shown).toMatch(/\p{Script=Cyrillic}/u);
      if (language !== 'de') expect(shown, language).not.toMatch(/[äöüß„]/);
    }
  });
});

it('translates both sentences when the queue cannot go on, not only the first one', () => {
  const waits = 'Workflow wartet auf eine ausdrückliche Schrittfreigabe.', rest = 'Die Queue setzt diesen Schritt nicht selbst erneut in Gang.';
  expect(coreFailure('en', `${waits} ${rest}`)).toBe('The workflow is waiting for a step to be approved. The queue does not restart this step by itself.');
  for (const language of ['fr', 'zh-CN', 'ru'] as const) {
    expect(coreFailure(language, `${waits} ${rest}`)).toBe([waits, rest].map(sentence => coreFailure(language, sentence)).join(language === 'zh-CN' ? '' : ' '));
  }
  expect(coreFailure('de', `${waits} ${rest}`)).toBe(`${waits} ${rest}`);
});
