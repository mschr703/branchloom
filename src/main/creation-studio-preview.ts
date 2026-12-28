import { spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { lstat, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { CreationStudioCall, StudioPreviewResult } from '../shared/creations';
import { modelParts } from '../shared/block-model';
import { modelPlace } from '../shared/block-model-roblox';
import type { CreationService } from './creation-service';
import { findStudio } from './roblox-studio-client';

export function studioEditor(): string | null {
  const installation = findStudio();
  if (typeof installation !== 'object') return null;
  try {
    const name = process.platform === 'win32' ? 'RobloxStudioBeta.exe' : 'RobloxStudio';
    const target = realpathSync.native(join(installation.cwd, name));
    if (relative(installation.cwd, target).toLowerCase() !== name.toLowerCase() || !statSync(target).isFile()) return null;
    return target;
  } catch { return null; }
}

/** Remove only our unchanged copy. Keep a version the person chose to save in the editor. */
export async function removePreview(place: string, xml: string): Promise<void> {
  try {
    const stat = await lstat(place);
    if (!stat.isFile() || stat.size !== Buffer.byteLength(xml) || await readFile(place, 'utf8') !== xml) return;
    await unlink(place);
    await rmdir(dirname(place));
  } catch { /* The editor may have moved or saved a different file here. */ }
}

export function launchPreview(program: string, place: string, closed?: () => Promise<void>): Promise<void> {
  const pass = ['SystemRoot', 'WINDIR', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'HOME', 'USER', 'USERNAME', 'TMP', 'TEMP', 'TMPDIR', 'PATH', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)'];
  return new Promise((resolve, reject) => {
    const child = spawn(program, [place], { shell: false, cwd: dirname(program), stdio: 'ignore',
      env: Object.fromEntries(pass.map(name => [name, process.env[name]])) });
    child.once('error', reject);
    if (closed) child.once('exit', () => { void closed(); });
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/** Only an explicit local preview. The current place, MCP and Team Create are never addressed. */
export async function previewCreation(service: Pick<CreationService, 'studioModel'>, call: CreationStudioCall,
  enabled: () => boolean, options: { root?: string; find?: typeof studioEditor; launch?: typeof launchPreview } = {}): Promise<StudioPreviewResult> {
  if (!enabled()) return 'unavailable';
  const program = (options.find ?? studioEditor)();
  if (!program) return 'missing';
  const model = await service.studioModel(call);
  if (!model || !enabled()) return 'changed';
  const xml = modelPlace(model.name, modelParts(model.model));
  let clean: (() => Promise<void>) | undefined;
  try {
    const folder = await mkdtemp(join(options.root ?? tmpdir(), 'branchloom-studio-'));
    const place = join(folder, 'Branchloom-Preview-' + folder.slice(-6) + '.rbxlx');
    await writeFile(place, xml, { flag: 'wx', mode: 0o600 });
    const remove = () => removePreview(place, xml);
    clean = remove;
    if (call.team) {
      const current = await service.studioModel(call);
      if (!current || current.model !== model.model || current.name !== model.name) return 'changed';
    }
    if (!enabled() || (options.find ?? studioEditor)() !== program) return 'unavailable';
    await (options.launch ?? launchPreview)(program, place, remove);
    clean = undefined;
    return 'started';
  } catch { return 'failed'; }
  finally { await clean?.(); }
}
