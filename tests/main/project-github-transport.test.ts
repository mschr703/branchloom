import { delimiter, join, parse } from 'node:path';
import { homedir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { githubCliTransport, githubCliWithConfig } from '../../src/main/project-github-transport';

const child = vi.hoisted(() => ({ run: vi.fn(), end: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile: child.run }));
vi.mock('node:fs/promises', () => ({ access: vi.fn() }));

const root = parse(process.cwd()).root;
const cli = join(root, 'test-gh-cli');
const profile = join(root, 'test-gh-profile');
const path = 'repos/example/sample/collaborators/guest';

function reply(output: string, errorCode?: number) {
  child.run.mockImplementationOnce((_file, _args, _options, callback) => {
    callback(errorCode ? { code: errorCode, message: 'private error text' } : null, output);
    return { stdin: { on: () => ({ end: child.end }) } };
  });
}
beforeEach(() => {
  vi.stubEnv('PATH', ['.', process.cwd(), cli].join(delimiter));
  vi.stubEnv('GITHUB_TOKEN', 'disallowed');
  vi.stubEnv('GH_CONFIG_DIR', 'untrusted');
  vi.stubEnv('GH_DEBUG', 'api');
  vi.stubEnv('GH_TOKEN', 'disallowed');
  vi.stubEnv('GH_HOST', 'outside.invalid');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('uses the trusted executable, signed-in account and no shell, and writes the role only to stdin', async () => {
  reply('HTTP/2.0 201 Created\r\nX-Private: never-return\r\n\r\n{"id":123}\n');
  expect(await githubCliTransport('PUT', path, { permission: 'pull' })).toEqual({ status: 201, body: { id: 123 } });
  const [file, args, options] = child.run.mock.calls[0]!;
  expect(file).toBe(join(cli, process.platform === 'win32' ? 'gh.exe' : 'gh'));
  expect(args.slice(0, 6)).toEqual(['api', '--hostname', 'github.com', '--method', 'PUT', '--include']);
  expect(args.slice(-3)).toEqual(['--input', '-', path]);
  expect(child.end).toHaveBeenCalledWith('{"permission":"pull"}');
  expect(options.shell).toBeUndefined();
  expect(options.cwd).toBe(homedir());
  expect(options.env).toMatchObject({ GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com' });
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR', 'GH_DEBUG']) expect(options.env[key]).toBeUndefined();
});

it('maps nonzero HTTP errors to just the status and honors only an explicit isolated profile', async () => {
  reply('HTTP/2.0 404 Not Found\n\n{"message":"private details"}', 1);
  expect(await githubCliWithConfig(profile)('GET', path)).toEqual({ status: 404 });
  expect(child.run.mock.calls[0]![2].env.GH_CONFIG_DIR).toBe(profile);
  reply('HTTP/1.1 204 No Content\n\n');
  expect(await githubCliTransport('DELETE', path)).toMatchObject({ status: 204 });
});

it('refuses arbitrary URLs or options and never passes through raw CLI or malformed API errors', async () => {
  for (const bad of ['--verbose', 'https://other.invalid/repos/x/y', 'repos/../admin', 'repos/x/%2E%2E/admin']) {
    await expect(githubCliTransport('GET', bad)).rejects.toThrow();
  }
  expect(child.run).not.toHaveBeenCalled();
  reply('private text', 1);
  await expect(githubCliTransport('GET', path)).rejects.toThrow('GitHub konnte nicht erreicht werden.');
  reply('HTTP/2.0 200 OK\n\nprivate text');
  await expect(githubCliTransport('GET', path)).rejects.toThrow('GitHub konnte nicht erreicht werden.');
});
