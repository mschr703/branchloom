import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** An optional team build must never open the installed app's live project database. */
export function profileForDistribution(appData: string, packaged: boolean, origin: string | null): string {
  if (!packaged || !origin) return join(appData, 'jarvis-studio');
  return join(appData, 'Branchloom Teams', createHash('sha256').update(origin).digest('hex').slice(0, 24));
}

/** Leave room for the coordinator path in the invitation endpoint limit. */
export function cloudAccountOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length + '/cloud'.length > 300 || !value.startsWith('https://')) return null;
  return URL.parse(value)?.origin === value ? value : null;
}

/** Resolve once in the main process. Credentials never follow an invitation or a renderer setting. */
export function resolveCloudAccountOrigin(app: { isPackaged: boolean; getAppPath(): string }): string | null {
  if (!app.isPackaged) return cloudAccountOrigin(process.env.BRANCHLOOM_CLOUD_ORIGIN);
  try {
    const base = app.getAppPath();
    const manifest = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8'));
    if (!Object.hasOwn(manifest, 'branchloomTeamService')) return null;
    const path = join(base, 'branchloom-cloud.json');
    const info = lstatSync(path);
    if (info.isFile() && info.size <= 1024) {
      const origin = cloudAccountOrigin(JSON.parse(readFileSync(path, 'utf8')));
      if (origin && createHash('sha256').update(origin).digest('hex') === manifest.branchloomTeamService) return origin;
    }
  } catch {
    // A damaged team package must never fall back to the installed application's profile.
  }
  throw new Error('Das Branchloom-Paket ist unvollständig. Bitte entpacke die Anwendung erneut.');
}
