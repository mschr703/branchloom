import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertSafeModelContext } from './sensitive-content';
import type { RojoSession } from '../shared/device-tools';

// Only the verified, portable Windows release. Never run a project-supplied executable or config.
const rojoHash = '581d35ba0b4220c8bc8346e35e07b86dfdc82eda6e7e6cbe5130d6951178606f';
const address = '127.0.0.1';
const emptyPort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, address, () => {
    const bound = probe.address();
    probe.close(() => typeof bound === 'object' && bound ? resolve(bound.port) : reject(Error('port')));
  });
});

/** No project tree, symlinks, plugin files or executable scripts are served. A fresh folder in
 * ServerStorage holds inert ModuleScripts and never mirrors the user's map or a Script Sync path. */
export async function readRojoSelection(files: string[]) {
  if (!files.length || files.length > 32) throw Error('selection');
  const chosen = new Map<string, string>();
  let total = 0;
  for (const file of files) {
    const name = basename(file).replace(/\.lua[u]?$/i, '');
    if (name === basename(file) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name) ||
      [...chosen.keys()].some(key => key.toLowerCase() === name.toLowerCase())) throw Error('name');
    const info = await lstat(file);
    if (!info.isFile() || info.size > 256 * 1024 || (total += info.size) > 1024 ** 2) throw Error('size');
    const bytes = await readFile(file);
    if (bytes.length !== info.size) throw Error('changed');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw Error('invalid');
    assertSafeModelContext([{ field: name, text }]);
    chosen.set(name, text);
  }
  return chosen;
}

export class RojoPreview {
  private child?: ChildProcess;
  private pending = false;
  private session?: RojoSession;
  private generation = 0;
  constructor(private readonly executable: string, private readonly choose: () => Promise<string[]>,
    private readonly confirm: (files: string[], folder: string) => Promise<boolean>) {}

  current() { return this.session; }
  stop() {
    this.generation++;
    this.child?.kill();
    this.child = undefined;
    this.session = undefined;
  }

  async start() {
    if (this.child || this.pending) return;
    this.pending = true;
    const generation = this.generation;
    let folder: string | undefined;
    try {
      const paths = await this.choose();
      if (!paths.length || generation !== this.generation) return;
      const selection = await readRojoSelection(paths);
      const target = 'Branchloom_' + randomUUID().replaceAll('-', '');
      if (!await this.confirm([...selection.keys()], target) || generation !== this.generation) return;
      const port = await emptyPort();
      folder = await mkdtemp(join(tmpdir(), 'branchloom-rojo-'));
      const modules: Record<string, unknown> = { $className: 'Folder', $ignoreUnknownInstances: true };
      let index = 0;
      for (const [name, content] of selection) {
        const path = 'draft' + (++index) + '.luau';
        await writeFile(join(folder, path), content, { flag: 'wx', mode: 0o600 });
        modules[name] = { $path: path };
      }
      const project = { name: target, tree: { $className: 'DataModel', $ignoreUnknownInstances: true,
        ServerStorage: { $className: 'ServerStorage', $ignoreUnknownInstances: true, [target]: modules } } };
      await writeFile(join(folder, 'default.project.json'), JSON.stringify(project), { flag: 'wx' });
      const digest = createHash('sha256').update(await readFile(this.executable)).digest('hex');
      if (digest !== rojoHash) throw Error('changed');
      if (generation !== this.generation) return;
      const cwd = folder;
      const child = spawn(this.executable, ['serve','--address',address,'--port',String(port),'--color','never'], {
        windowsHide: true, cwd, stdio: 'ignore', env: { SystemRoot: process.env.SystemRoot, TEMP: cwd, TMP: cwd },
      });
      this.child = child;
      const timer = setTimeout(() => { if (this.child === child) this.stop(); }, 600_000);
      timer.unref();
      child.once('error', () => { if (this.child === child) this.stop(); });
      child.once('close', () => {
        clearTimeout(timer);
        if (this.child === child) { this.child = undefined; this.session = undefined; }
        void rm(cwd, { force: true, recursive: true, maxRetries: 5 }).catch(() => undefined);
      });
      folder = undefined;
      // Rojo 7.8.1 speaks MessagePack. Match the fixed projectName key and the unique
      // 43-byte str8 value. Do not trust a successful HTTP response from another local service.
      const identity = Buffer.concat([Buffer.of(0xab), Buffer.from('projectName'), Buffer.of(0xd9, target.length), Buffer.from(target)]);
      for (let i = 0; i < 30 && this.child === child; i++) {
        await sleep(160);
        const info = await fetch('http://' + address + ':' + port + '/api/rojo', { redirect: 'error', signal: AbortSignal.timeout(600) })
          .then(async result => {
            if (!result.ok || result.headers.get('content-type') !== 'application/msgpack' || !result.body) return false;
            const reader = result.body.getReader();
            let data = Buffer.alloc(0);
            try {
              while (data.length < 4096) {
                const { done, value } = await reader.read();
                if (done) return data.includes(identity);
                if (data.length + value.length > 4096) return false;
                data = Buffer.concat([data, value]);
              }
              return false;
            } finally { await reader.cancel().catch(() => undefined); }
          }).catch(() => false);
        if (info && this.child === child) {
          this.session = { target, port, count: selection.size };
          return;
        }
      }
      if (this.child === child) this.stop();
      throw Error('service');
    } finally {
      this.pending = false;
      if (folder) await rm(folder, { force: true, recursive: true, maxRetries: 5 });
    }
  }
}
