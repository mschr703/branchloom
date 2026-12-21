import { spawn } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { ModelResults, StudioBinding, StudioTarget } from '../shared/result-models';
import { studioPreviewScript } from './studio-preview-script';
import { parseStudioModels } from './studio-models';

type Tool = 'list_roblox_studios' | 'get_studio_state' | 'execute_luau';
type Call = (tool: Tool, args: Record<string, string>) => Promise<string>;
const offline = () => new Error('Studio unavailable');

// Studio updates this launcher. Read only the version token, never run a shell or use a project path.
async function executable() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) throw offline();
  const root = join(process.env.LOCALAPPDATA, 'Roblox');
  const launcher = join(root, 'mcp.bat');
  if ((await stat(launcher)).size > 8192) throw offline();
  const version = (await readFile(launcher, 'utf8')).match(/\\Versions\\(version-[0-9a-f]{12,32})\\StudioMCP\.exe"/i)?.[1];
  if (!version) throw offline();
  const path = join(root, 'Versions', version, 'StudioMCP.exe');
  if (relative(await realpath(root), await realpath(path)) !== join('Versions', version, 'StudioMCP.exe')) throw offline();
  return path;
}

/** One bounded stdio exchange per discovery or snapshot. No agent prompts, shell, or credentials. */
async function session<T>(run: (call: Call) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const command = await executable();
  signal?.throwIfAborted();
  const env = Object.fromEntries(['LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP']
    .map(key => [key, process.env[key]]));
  const child = spawn(command, [], { cwd: dirname(command), windowsHide: true, env, stdio: ['pipe', 'pipe', 'ignore'] });
  let seq = 0, pending: { id: number; resolve: (value: any) => void; reject: (error: Error) => void } | undefined;
  let buffer = '', closed = false;
  function stop() {
    if (closed) return;
    closed = true;
    pending?.reject(offline());
    pending = undefined;
    child.stdin.destroy();
    child.kill();
  }
  const timer = setTimeout(stop, 16000);
  signal?.addEventListener('abort', stop, { once: true });
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.on('error', stop);
  child.stdout.on('error', stop);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 512_000) return stop();
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      try {
        const response = JSON.parse(line);
        if (!pending || response.id !== pending.id) continue;
        if (response.error || !response.result || response.result.isError) return stop();
        pending.resolve(response.result);
        pending = undefined;
      } catch { stop(); }
    }
  });
  const send = (method: string, params: unknown, id?: number) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const request = (method: string, params: unknown) => new Promise<any>((resolve, reject) => {
    if (closed || pending) return reject(offline());
    pending = { id: ++seq, resolve, reject };
    send(method, params, seq);
  });
  try {
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'Branchloom Preview', version: '1' } });
    send('notifications/initialized', {});
    return await run(async (name, args) => {
      const reply = await request('tools/call', { name, arguments: args });
      const value = reply.content?.[0]?.text;
      if (typeof value !== 'string' || value.length === 0) throw offline();
      return value;
    });
  } finally { signal?.removeEventListener('abort', stop); clearTimeout(timer); stop(); }
}

export function localStudios(raw: string): StudioTarget[] {
  const entries = JSON.parse(raw)?.studios;
  if (!Array.isArray(entries) || entries.length > 64) throw offline();
  const choices: StudioTarget[] = [];
  for (const item of entries) {
    if (item?.mode !== 'Edit' || item.persistedToCloud !== false || typeof item.id !== 'string' ||
      !/^[a-z0-9{}-]{6,80}$/i.test(item.id) || typeof item.file !== 'string' ||
      !/^[^\\/:*?"<>|\u0000-\u001f]{1,180}\.rbxlx?$/i.test(item.file)) continue;
    choices.push({ id: item.id, file: item.file });
  }
  return choices.filter(row => choices.every(other => row === other ||
    (row.id !== other.id && row.file.toLowerCase() !== other.file.toLowerCase())));
}

async function list(call: Call, selected?: StudioTarget) {
  for (let i = 0; i < 10; i++) {
    const targets = localStudios(await call('list_roblox_studios', {}));
    if (selected ? targets.some(t => t.id === selected.id && t.file === selected.file) : targets.length) return targets;
    await wait(350);
  }
  if (selected) throw offline();
  return [];
}

export const discoverStudios = (signal?: AbortSignal) => session(call => list(call), signal);

export async function inspectStudio(target: StudioBinding, call: Call): Promise<ModelResults> {
  const code = studioPreviewScript(target.objectPath);
  await list(call, target);
  const scope = { studio_id: target.id };
  const state = await call('get_studio_state', scope);
  if (!/^\s*(?:-\s*)?Current Studio Mode: Edit\s*$/m.test(state) || state.split('Current Studio Mode:').length !== 2) throw offline();
  const raw = await call('execute_luau', { ...scope, datamodel_type: 'Edit', code });
  if (raw === 'missingPath') return { models: [], rejected: 0, issue: 'missingPath' };
  try { return parseStudioModels(raw); }
  catch { return { models: [], rejected: 0, issue: 'invalid' }; }
}

export const captureStudio = (target: StudioBinding, signal?: AbortSignal) => session(call => inspectStudio(target, call), signal);
