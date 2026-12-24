import { join } from 'node:path';

/**
 * The name behind `--test-profile=<name>`, or null for an ordinary start.
 * Everything that only resembles this option stops the start: a typing mistake must never open the usual profile.
 */
export function requestedTestProfile(argv: readonly string[]): string | null {
  const given = argv.slice(1).filter(value => /^[-/]+test[-_]?profil/i.test(value));
  if (!given.length) return null;
  const name = given.length === 1 ? /^--test-profile=([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)$/.exec(given[0]!)?.[1] : undefined;
  if (!name)
    throw new Error('Branchloom wurde nicht gestartet, weil der Name des Testprofils fehlt oder ungültig ist. '
      + 'Richtig ist zum Beispiel --test-profile=laptop, mit kleinen Buchstaben, Ziffern und Bindestrichen.');
  return name;
}

/** Test profiles lie beside the usual profile, never inside it. */
export const testProfileDirectory = (appData: string, name: string): string => join(appData, 'Branchloom Test Profiles', name);
