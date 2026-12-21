import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';

export type GitHubTransport = (
  method: 'GET' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: { permission?: 'pull' | 'push' },
) => Promise<{ status: number; body?: unknown }>;

const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' };
const timeout = 20_000;
const maxBuffer = 3 * 1024 * 1024;
const failure = 'GitHub konnte nicht erreicht werden. Prüfe Verbindung und Anmeldung.';

function environment() {
  // Use the signed-in desktop account, not a workflow token inherited from another process.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|LANG)$/i.test(key)));
  return { ...env, GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_HOST: 'github.com' };
}

function validatePath(path: string) {
  // gh also accepts fully qualified URLs and command-line flags. Both transports
  // use the same fixed GitHub.com REST resources, with no free-form URL input.
  if (!/^(?:repos\/|users\/|user(?:$|\/))/.test(path) ||
      /[\\#\s:{}]|\/\.\.?(?:[/?]|$)|\/\/|%(?!2F)/i.test(path)) throw new Error(failure);
}

async function executable() {
  const name = process.platform === 'win32' ? 'gh.exe' : 'gh';
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || !relative(process.cwd(), dir)) continue;
    const candidate = join(dir, name);
    try { await access(candidate, constants.X_OK); return candidate; }
    catch { /* Continue with the next absolute directory. */ }
  }
  throw new Error('GitHub CLI (gh) fehlt. Bitte installieren und Branchloom neu starten.');
}

/** Only after an explicit local click. The one-time code and all input stay in the user's terminal. */
export async function launchGitHubLogin(): Promise<void> {
  const manual = 'Bitte im Terminal „gh auth login --hostname github.com --web“ ausführen.';
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error(manual);
  const github = await executable();
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      "Start-Process -FilePath $env:BRANCHLOOM_GH_PATH -ArgumentList 'auth login --hostname github.com --web' -WindowStyle Normal -ErrorAction Stop"],
    { cwd: homedir(), env: { ...environment(), BRANCHLOOM_GH_PATH: github }, windowsHide: true, timeout },
    error => error ? reject(new Error(manual)) : resolve());
  });
}

export const githubCliTransport: GitHubTransport = (...request) => runCli(undefined, ...request);

/** Trusted process configuration for an isolated CLI profile. Never accept this path from IPC or a team server. */
export function githubCliWithConfig(absoluteDirectory: string): GitHubTransport {
  if (!isAbsolute(absoluteDirectory) || /[\x00-\x1f]/.test(absoluteDirectory)) throw new Error('Invalid CLI profile.');
  return (...request) => runCli(absoluteDirectory, ...request);
}

async function runCli(config: string | undefined, ...[method, path, body]: Parameters<GitHubTransport>)
  : ReturnType<GitHubTransport> {
  validatePath(path);
  const github = await executable();
  const args = ['api', '--hostname', 'github.com', '--method', method, '--include',
    ...Object.entries(headers).flatMap(([key, value]) => ['--header', key + ': ' + value]),
    ...(body ? ['--input', '-'] : []), path];
  return new Promise((resolve, reject) => {
    const child = execFile(github, args, {
      cwd: homedir(), env: { ...environment(), ...(config ? { GH_CONFIG_DIR: config } : {}),
        GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
      encoding: 'utf8', windowsHide: true, timeout, maxBuffer,
    }, (error, stdout) => {
      // gh exits non-zero on HTTP errors. Only return the status, never the child error,
      // headers, stderr or an API error body (they may contain private repository data).
      const status = Number(/^HTTP\/\d+(?:\.\d+)? (\d{3})\b/.exec(stdout)?.[1]);
      if (status >= 400 && status < 600) return resolve({ status });
      if (error || !status) return reject(new Error(error?.code === 4
        ? 'Bitte zuerst bei GitHub anmelden.' : failure));
      const separator = stdout.match(/\r?\n\r?\n/);
      const content = separator ? stdout.slice((separator.index ?? 0) + separator[0].length).trim() : '';
      try { resolve({ status, body: content ? JSON.parse(content) : undefined }); }
      catch { reject(new Error(failure)); }
    });
    child.stdin?.on('error', () => {}).end(body ? JSON.stringify(body) : '');
  });
}

/** Server-side adapter for GitHub App user access tokens. The caller binds the credential
 * to one authenticated user. Installation-only tokens cannot accept a user's invitation. */
export function githubAppTransport(userAccessToken: () => Promise<string>, session?: AbortSignal): GitHubTransport {
  return async (method, path, body) => {
    try {
      validatePath(path);
      session?.throwIfAborted();
      const token = await userAccessToken();
      if (!token || /\s/.test(token)) throw new Error();
      const deadline = AbortSignal.timeout(timeout);
      const response = await fetch('https://api.github.com/' + path, {
        method, redirect: 'error', signal: session ? AbortSignal.any([session, deadline]) : deadline,
        headers: { ...headers, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
          'User-Agent': 'Branchloom' },
        body: body && JSON.stringify(body),
      });
      if (!response.ok || response.status === 204) {
        await response.body?.cancel();
        return { status: response.status };
      }
      const raw = await response.text();
      if (raw.length > maxBuffer) throw new Error();
      return { status: response.status, body: JSON.parse(raw) };
    } catch { throw new Error(failure); }
  };
}
