import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { access, copyFile, constants, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import type { OptionalTool, ToolAction, ToolStatus, ToolStatusReport } from '../shared/device-tools';
import { RojoPreview } from './rojo-preview';
import { findStudio } from './roblox-studio-client';

// Neither the renderer nor a downloaded catalogue can supply a binary, a command or a destination.
const releases = {
  rojo: { name: 'Rojo', version: '7.8.1', bytes: 4889294, space: 48, file: 'rojo.exe',
    url: 'https://github.com/rojo-rbx/rojo/releases/download/v7.8.1/rojo-7.8.1-windows-x86_64.zip',
    sha: '24e97b03021afe7a24f32823098bb32b050f79b861d2eeb7247c1e491f146ee4' },
  'rojo-plugin': { name: 'Rojo · Studio', version: '7.8.1', bytes: 598115, space: 3, file: 'Rojo.rbxm',
    url: 'https://github.com/rojo-rbx/rojo/releases/download/v7.8.1/Rojo.rbxm',
    sha: '34025530f334bdd317bc3a4db930234192beec3130c3e31a204dce8ed6577e73' },
  blender: { name: 'Blender', version: '4.5.18', bytes: 398359975, space: 2400, file: 'blender-4.5.18-windows-x64/blender.exe',
    url: 'https://download.blender.org/release/Blender4.5/blender-4.5.18-windows-x64.zip',
    sha: 'a30713554b8fe83e92114d7792a75cbc5204333b6edd886852c82195572a6c34' },
} as const;
const tools = Object.keys(releases) as OptionalTool[];
const present = (path: string) => access(path).then(() => true, () => false);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const execute = promisify(execFile);

export async function verifiedDownload(id: OptionalTool, path: string, signal: AbortSignal, load = fetch) {
  const item = releases[id];
  const response = await load(item.url, { credentials: 'omit', signal, referrerPolicy: 'no-referrer' });
  if (!response.ok || !response.body) throw Error('download');
  const digest = createHash('sha256');
  let length = 0;
  async function* checked() {
    const reader = response.body!.getReader();
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > item.bytes) throw Error('changed');
        digest.update(part.value);
        yield part.value;
      }
    } finally { await reader.cancel().catch(() => undefined); }
  }
  await pipeline(checked(), createWriteStream(path, { flags: 'wx' }), { signal });
  if (length !== item.bytes || digest.digest('hex') !== item.sha) throw Error('changed');
}

export class DeviceTools {
  private preview?: RojoPreview;
  private previewRequest = 0;
  prepareRojo(choose: () => Promise<string[]>, confirm: (names: string[], folder: string) => Promise<boolean>) {
    this.preview = new RojoPreview(join(this.folder('rojo'), releases.rojo.file), choose, confirm);
  }
  close() { this.previewRequest++; this.preview?.stop(); for (const task of this.working.values()) task.abort(); }
  private readonly working = new Map<OptionalTool, AbortController>();
  constructor(private readonly root: string, private readonly approve: (items: ToolStatus[]) => Promise<boolean>,
    private readonly show: (file: string) => void, private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly load = fetch) {}

  private folder(id: OptionalTool): string {
    return id === 'rojo-plugin' ? join(this.env.LOCALAPPDATA!, 'Roblox', 'Plugins') : join(this.root, id + '-' + releases[id].version);
  }

  private async state(id: OptionalTool, recheck = false): Promise<ToolStatus['state']> {
    if (!recheck && this.working.has(id)) return 'busy';
    if (process.platform !== 'win32' || process.arch !== 'x64' || !this.env.LOCALAPPDATA || !this.env.SystemRoot) return 'unsupported';
    const item = releases[id], folder = this.folder(id), dest = join(folder, item.file);
    if (await present(folder)) {
      if ((await lstat(folder)).isSymbolicLink() || resolve(await realpath(folder)).toLowerCase() !== resolve(folder).toLowerCase()) return 'conflict';
      if (id === 'rojo-plugin') {
        if (await present(dest)) return (await lstat(dest)).size === item.bytes && hash(await readFile(dest)) === item.sha ? 'managed' : 'conflict';
        if ((await readdir(folder)).some(file => /rojo/i.test(file))) return 'conflict';
      } else {
        const marker = await readFile(join(folder, '.verified'), 'utf8').catch(() => '');
        return marker === item.sha && await present(dest) ? 'managed' : 'conflict';
      }
    }
    if (id !== 'rojo-plugin') {
      const paths = (this.env.PATH || '').split(';').filter(p => /^[A-Za-z]:[\\/]/.test(p));
      if (id === 'blender' && this.env.ProgramFiles) {
        const base = join(this.env.ProgramFiles, 'Blender Foundation');
        for (const dir of await readdir(base).catch(() => [])) paths.push(join(base, dir));
      }
      for (const path of paths) if (await present(join(path, basename(item.file)))) return 'detected';
    }
    const space = await statfs(id === 'rojo-plugin' ? this.env.LOCALAPPDATA : dirname(this.root));
    return space.bavail * space.bsize < (item.space + 512) * 1024 ** 2 ? 'space' : 'available';
  }

  private async inspect(id: OptionalTool): Promise<ToolStatus> {
    const { name, version, bytes, space, url } = releases[id];
    return { id, name, version, bytes, space, source: new URL(url).hostname, state: await this.state(id).catch(() => 'conflict' as const) };
  }

  private async install(id: OptionalTool, signal: AbortSignal) {
    await mkdir(this.root, { recursive: true });
    const temp = await mkdtemp(join(this.root, 'install-'));
    try {
      const archive = join(temp, 'download');
      const limit = AbortSignal.any([signal, AbortSignal.timeout(20 * 60_000)]);
      await verifiedDownload(id, archive, limit, this.load);
      const item = releases[id], folder = this.folder(id);
      if (id === 'rojo-plugin') {
        await mkdir(folder, { recursive: true });
        if (resolve(await realpath(folder)).toLowerCase() !== resolve(folder).toLowerCase()) throw Error('conflict');
        signal.throwIfAborted();
        await copyFile(archive, join(folder, item.file), constants.COPYFILE_EXCL);
        return;
      }
      const unpacked = join(temp, 'portable');
      await mkdir(unpacked);
      await execute(join(this.env.SystemRoot!, 'System32', 'tar.exe'), ['-xf', archive, '-C', unpacked],
        { signal: limit, windowsHide: true, cwd: temp });
      const executable = join(unpacked, item.file);
      const result = await execute(executable, ['--version'], { signal: limit, timeout: 45_000, windowsHide: true, cwd: dirname(executable) });
      if (!result.stdout.includes(item.version)) throw Error('version');
      // A Windows installation can report the right version even if a long path
      // prevents the bundled glTF operators from loading. Test before marking it ready.
      if (id === 'blender') {
        const profile = join(temp, 'probe');
        await mkdir(profile);
        try {
          const result = await execute(executable, [
            '--background', '--factory-startup', '--offline-mode', '--disable-autoexec', '--python-exit-code', '1',
            '--python-expr', "import bpy; bpy.ops.export_scene.gltf.get_rna_type(); bpy.ops.import_scene.gltf.get_rna_type(); print('GLTF_OK')",
          ], {
            signal: limit, timeout: 120_000, windowsHide: true, cwd: profile,
            env: { SystemRoot: this.env.SystemRoot, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile,
              TEMP: profile, TMP: profile, BLENDER_USER_CONFIG: profile, BLENDER_USER_SCRIPTS: profile, BLENDER_USER_DATAFILES: profile },
          });
          if (!result.stdout.includes('GLTF_OK')) throw Error('blender');
        } catch { throw Error('blender'); }
      }
      await writeFile(join(unpacked, '.verified'), item.sha, { flag: 'wx' });
      signal.throwIfAborted();
      await rename(unpacked, folder);
    } finally { await rm(temp, { recursive: true, force: true, maxRetries: 3 }); }
  }

  async handle(request: Exclude<ToolAction, { action: 'copyStudio' }>): Promise<ToolStatusReport> {
    const report = async (failure?: ToolStatusReport['failure']) => ({
      rojo: this.preview?.current(), studio: typeof findStudio(process.platform, this.env) === 'object', tools: await Promise.all(tools.map(id => this.inspect(id))), failure,
    });
    if (request?.action === 'inspect') return report();
    if (!request) return report('failed');
    if (request.action === 'stopRojo') { this.previewRequest++; this.preview?.stop(); return report(); }
    if (request.action === 'startRojo') {
      const current = ++this.previewRequest;
      if (!this.preview || (await this.inspect('rojo')).state !== 'managed') return report('failed');
      if (current !== this.previewRequest) return report('cancelled');
      try { await this.preview.start(); return report(); } catch { return report('failed'); }
    }
    if (request.action === 'cancel') { this.working.get(request.tool)?.abort(); return report('cancelled'); }
    const ids = request.action === 'setup' ? request.tools : [request.tool];
    if (!Array.isArray(ids) || !ids.length || ids.length > tools.length ||
      new Set(ids).size !== ids.length || !ids.every(id => tools.includes(id))) return report('failed');
    const items = await Promise.all(ids.map(id => this.inspect(id)));
    if (request.action === 'reveal' && items[0]?.state === 'managed') {
      this.show(join(this.folder(request.tool), releases[request.tool].file));
      return report();
    }
    if ((request.action !== 'install' && request.action !== 'setup') || this.working.size ||
      items.some(item => item.state !== 'available')) return report('failed');
    const task = new AbortController();
    for (const id of ids) this.working.set(id, task);
    let failure: ToolStatusReport['failure'];
    try {
      if (await this.approve(items) && !task.signal.aborted) {
        for (const id of ids) {
          task.signal.throwIfAborted();
          const fresh = { state: await this.state(id, true) };
          if (fresh.state === 'managed' || fresh.state === 'detected') continue;
          if (fresh.state !== 'available') throw Error('unavailable');
          await this.install(id, task.signal);
        }
      } else failure = 'cancelled';
    } catch (reason) { failure = task.signal.aborted ? 'cancelled' : reason instanceof Error && (reason.message === 'changed' || reason.message === 'blender') ? reason.message : 'failed'; }
    finally { for (const id of ids) this.working.delete(id); }
    return report(failure);
  }
}
