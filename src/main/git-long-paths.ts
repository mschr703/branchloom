/** Git can otherwise report a present file as deleted when only the card path
 * exceeds MAX_PATH. Scope the setting to our process, including older checkouts. */
export const gitPathOptions = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];

/** Git keeps its own limit of about 215 characters for the folder of a working copy. core.longpaths does not change it. */
export const folderTooDeep = (stderr?: string | null): boolean => /\$GIT_DIR' too big/i.test(stderr ?? '');

// A failed directory traversal can still return status 0. Reports of line-ending
// conversion from add/checkout, on the other hand, do not imply missing paths.
export function requireCompleteGitPaths(args: readonly string[], stderr?: string | null): void {
  if (process.platform !== 'win32' || !stderr?.trim()) return;
  if (folderTooDeep(stderr))
    throw new Error('Der Pfad der Arbeitskopie ist für Git unter Windows zu lang. Branchloom braucht einen kürzeren Speicherort.');
  if (/filename too long|file name too long|dateiname (?:ist )?zu lang/i.test(stderr))
    throw new Error('Git kann einen langen Windows-Pfad nicht lesen. Kürze den Ordnernamen oder prüfe die Git-Einstellung für lange Pfade.');
  // Git names the first folder it could not open. Nobody should have to look for it.
  const folder = /could not open directory '(.+?)\/?': /i.exec(stderr)?.[1];
  if (folder) throw new Error(`Git kann den Ordner „${folder}“ nicht lesen. Prüfe seine Zugriffsrechte und die Länge des Pfads.`);
  if (args.includes('status') || (args.includes('ls-files') && args.includes('--others')) ||
      /could not open directory|cannot stat|unable to (?:access|create) file/i.test(stderr))
    throw new Error('Git konnte nicht alle Dateien lesen. Prüfe lange Pfade und die Zugriffsrechte im Ordner.');
}

/** Only apply to an allowlisted child environment, before adding push guards. */
export const gitPathEnvironment: Readonly<Record<string, string>> = process.platform === 'win32'
  ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.longpaths', GIT_CONFIG_VALUE_0: 'true' } : {};
