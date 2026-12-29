import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export interface StudioCommand { executable: string; args: string[]; cwd: string }
export interface StudioTool { name: string; description?: string; inputSchema: { type: 'object'; properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown>; annotations?: unknown; _meta?: Record<string, unknown> }
export interface StudioAnswer { content: Array<{ type: string; text?: string } & Record<string, unknown>>; isError?: boolean }

/** Studio updates the batch file with every version. Only the name of the version is read from it, no shell ever runs it. */
function windowsProgram(folder: string): string | null {
  try {
    const launcher = join(folder, 'mcp.bat');
    const version = statSync(launcher).size > 8_192 ? undefined : /\\Versions\\(version-[0-9a-f]{12,32})\\StudioMCP\.exe"/i.exec(readFileSync(launcher, 'utf8'))?.[1];
    if (!version) return null;
    const own = join('Versions', version, 'StudioMCP.exe'), root = realpathSync.native(folder), program = realpathSync.native(join(root, own));
    return relative(root, program).toLowerCase() === own.toLowerCase() ? program : null;
  } catch { return null; }
}

/** What the helper program needs. Nothing else of the surroundings of the app is handed over. */
const passed = ['LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'TMPDIR', 'USER', 'PATH'];

/** The connection that Roblox Studio brings along. It only runs on Windows and macOS. */
export function findStudio(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): StudioCommand | 'unsupported' | 'missing' {
  if (platform === 'win32') {
    const program = env.LOCALAPPDATA ? windowsProgram(join(env.LOCALAPPDATA, 'Roblox')) : null;
    return program ? { executable: program, args: [], cwd: dirname(program) } : 'missing';
  }
  if (platform !== 'darwin') return 'unsupported';
  const program = ['/Applications', join(env.HOME ?? '', 'Applications')].map(folder => join(folder, 'RobloxStudio.app/Contents/MacOS/StudioMCP')).find(path => existsSync(path));
  return program ? { executable: program, args: [], cwd: dirname(program) } : 'missing';
}

/** In development a script can stand in for Studio, so that the app can be checked on a computer without it. */
export const chosenStudio = (script?: string) => script ? { executable: 'node', args: [script], cwd: dirname(script) } : findStudio();

const MAX_LINE = 64 * 1024 * 1024;
interface Waiting { resolve: (value: unknown) => void; reject: (error: Error) => void }

/** One conversation with Roblox Studio over the lines of its helper program. */
export class StudioClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, Waiting>();
  private readonly ready: Promise<unknown>;
  private rest: string[] = [];
  private size = 0;
  private last = 0;
  private ended = false;

  constructor({ executable, args, cwd }: StudioCommand, startTimeout = 20_000) {
    this.child = spawn(executable, args, { cwd, env: Object.fromEntries(passed.map(name => [name, process.env[name]])), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.on('error', () => this.end());
    this.child.on('exit', () => this.end());
    this.child.stdin.on('error', () => this.end());
    this.child.stderr.resume();
    this.child.stdout.setEncoding('utf8').on('data', (data: string) => this.read(data));
    this.ready = this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Branchloom', version: '1' } }, startTimeout)
      .then(() => this.write({ method: 'notifications/initialized' }));
    this.ready.catch(() => this.close());
  }

  get open(): boolean { return !this.ended; }

  async tools(): Promise<StudioTool[]> {
    await this.ready;
    const found: StudioTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.request('tools/list', cursor ? { cursor } : {}, 20_000) as { tools?: StudioTool[]; nextCursor?: string };
      found.push(...(page.tools ?? []).filter(tool => typeof tool?.name === 'string' && tool.inputSchema?.type === 'object'));
      cursor = page.nextCursor;
    } while (cursor && found.length < 500);
    return found;
  }

  async call(name: string, args: Record<string, unknown>, timeout = 30_000, signal?: AbortSignal, beforeSend?: () => boolean): Promise<StudioAnswer> {
    await this.ready;
    if (beforeSend && !beforeSend()) throw new Error('Studio copy changed.');
    const answer = await this.request('tools/call', { name, arguments: args }, timeout, signal) as StudioAnswer;
    if (!Array.isArray(answer?.content)) throw new Error('Unexpected answer from Roblox Studio.');
    return answer;
  }

  /** The program ends with its input. Whatever is left after a moment is ended with everything it started. */
  close(): void {
    if (this.ended) return;
    this.end();
    this.child.stdin.end();
    const { pid } = this.child;
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && pid) spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => this.child.kill());
      else this.child.kill();
    }, 2_000);
    timer.unref();
    this.child.once('exit', () => clearTimeout(timer));
  }

  private end(): void {
    this.ended = true;
    for (const { reject } of this.waiting.values()) reject(new Error('The connection to Roblox Studio has ended.'));
    this.waiting.clear();
  }

  private write(message: object): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  private request(method: string, params: object, timeout: number, signal?: AbortSignal): Promise<unknown> {
    if (this.ended) return Promise.reject(new Error('The connection to Roblox Studio has ended.'));
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); this.waiting.delete(id); };
      const give = (reason: string) => { done(); this.write({ method: 'notifications/cancelled', params: { requestId: id, reason } }); reject(new Error(reason)); };
      const stop = () => give('The run has ended.');
      const timer = setTimeout(() => give('Roblox Studio did not answer in time.'), timeout);
      this.waiting.set(id, { resolve: value => { done(); resolve(value); }, reject: error => { done(); reject(error); } });
      if (signal?.aborted) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      this.write({ id, method, params });
    });
  }

  private read(data: string): void {
    const lines = data.split('\n');
    this.rest.push(lines.shift()!);
    this.size += this.rest.at(-1)!.length;
    if (this.size > MAX_LINE) return this.close();
    for (const next of lines) {
      const line = this.rest.join('');
      this.rest = [next];
      this.size = next.length;
      this.message(line);
    }
  }

  private message(line: string): void {
    let message: { id?: unknown; method?: unknown; result?: unknown; error?: { message?: unknown } };
    try { message = JSON.parse(line); } catch { return; /* The program may print words of its own. */ }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      if (message.id !== undefined) this.write(message.method === 'ping' ? { id: message.id, result: {} } : { id: message.id, error: { code: -32601, message: 'Not offered.' } });
      return;
    }
    const waiting = this.waiting.get(message.id as number);
    if (!waiting) return;
    if (message.error) waiting.reject(new Error(String(message.error.message ?? 'Roblox Studio refused the request.').slice(0, 500)));
    else waiting.resolve(message.result);
  }
}
