import { expect, it } from 'vitest';
import { specialistSignals } from '../../src/shared/specialist-signals';

it.each(['Nur die Farbe der Login-Schaltfläche ändern', 'Anmeldung optisch überarbeiten',
  'Kontrast im Datenschutz-Dialog erhöhen', 'Login UI spacing', 'Das Layout am Getränkeautomaten anpassen',
  'Anmeldung ohne Sicherheitsprüfung optisch ändern', 'Die rechte Seite im Layout anpassen'])(
  'keeps purely visual work out of access review for "%s"', title => {
    expect(specialistSignals(title, ['Security'])).toEqual({ design: 'title' });
  });

it('distinguishes a named risk from a feature, unknown work or an unrelated identifier', () => {
  expect(specialistSignals('Getränkeautomat')).toEqual({});
  expect(specialistSignals('Getränkeautomat', ['Design'])).toEqual({ design: 'label' });
  expect(specialistSignals('Spieler können mehrfach gleichzeitig bezahlen')).toEqual({ disclosure: 'title' });
  expect(specialistSignals('Zugriffsrechte und Tastaturbedienung prüfen')).toEqual({ design: 'title', disclosure: 'title' });
  expect(specialistSignals('Build ausführen')).toEqual({});
  expect(specialistSignals('Die Anzahl der Elemente zweimal anzeigen')).toEqual({});
});
