import { git } from './git-defaults';
import { gitEnvironment } from './worktree-inspection';

const read = (root: string, ...args: string[]) => { try { return git(root, 'config', ...args); } catch { return ''; } };

/** The program at the start of a shell command, with quotes and backslashes read like Git does. */
function programOf(command: string): string | null {
  let word = '', quote = '';
  for (let index = command.length - command.trimStart().length; index < command.length; index++) {
    const char = command[index]!;
    if (quote ? char === quote : char === '"' || char === "'") quote = quote ? '' : char;
    else if (char === '\\' && quote !== "'") word += command[++index] ?? '';
    else if (!quote && /\s/.test(char)) break;
    else word += char;
  }
  return quote ? null : word.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, '');
}

/** The person's own SSH command, told not to ask. Null for a program nobody can tell that. */
function quietSsh(root: string, own: NodeJS.ProcessEnv): string | null {
  const command = own.GIT_SSH_COMMAND || read(root, '--get', 'core.sshCommand') || (own.GIT_SSH ? `'${own.GIT_SSH.replaceAll("'", "'\\''")}'` : 'ssh');
  const variant = (own.GIT_SSH_VARIANT || read(root, '--get', 'ssh.variant')).toLowerCase();
  const kind = variant && variant !== 'auto' ? variant : programOf(command);
  // Without this, ssh waits for a passphrase in a console that nobody can see.
  return kind === 'ssh' ? `${command} -oBatchMode=yes` : kind === 'plink' || kind === 'tortoiseplink' ? `${command} -batch` : null;
}

/** Always opens a window, whatever the environment says: git-for-windows/build-extra, git-credential-helper-selector.c. */
const selector = /(?:^|[\\/\s"'-])helper-selector(?:\.exe)?(?:["'\s]|$)/i;
/** These stay silent with the settings below or never ask at all. */
const silent = /^(?:manager|manager-core|wincred|store|cache|osxkeychain|libsecret)(?:\s|$)|[\\/]git-credential-(?:manager|manager-core|wincred|store|cache|osxkeychain|libsecret)(?:\.exe)?["']?(?:\s|$)|^!.*\bgh(?:\.exe)?["']?\s+auth\s+git-credential\s*$/i;

/** The configured helpers in their order, without those that could open a window. Null if all may stay. */
function quietHelpers(root: string, automatic: boolean): [key: string, value: string][] | null {
  const found = read(root, '--null', '--get-regexp', '^credential\\.(.*\\.)?helper$').split('\0').filter(Boolean).map((entry): [string, string] => {
    const end = entry.indexOf('\n');
    return end < 0 ? [entry, ''] : [entry.slice(0, end), entry.slice(end + 1)];
  });
  // An empty entry takes back every helper before it, also those from the settings of the whole computer.
  const all = found.slice(Math.max(0, found.map(([key, value]) => key === 'credential.helper' && !value.trim()).lastIndexOf(true)));
  const kept = all.filter(([, value]) => !value.trim() || !selector.test(value) && (!automatic || silent.test(value.trim())));
  return kept.length === all.length ? null : kept;
}

/**
 * Nothing may open a window or wait for an answer in the background.
 * `withheld` says that a program for the sign-in was left out for that reason.
 */
export function fetchEnvironment(root: string, automatic: boolean): { env: NodeJS.ProcessEnv; withheld: boolean } {
  const own = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^GIT_(?:SSH|SSL_|PROXY)/i.test(key)));
  const ssh = quietSsh(root, own), helpers = quietHelpers(root, automatic);
  const settings: [string, string][] = [['core.askPass', ''], ['credential.interactive', 'false'], ...helpers ? [['credential.helper', ''] as [string, string], ...helpers] : []];
  return { withheld: helpers !== null, env: { ...gitEnvironment(), ...own, ...(ssh ? { GIT_SSH_COMMAND: ssh } : {}),
    GIT_ALLOW_PROTOCOL: `file:git:http:https${ssh || !automatic ? ':ssh' : ''}`, GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', LC_ALL: 'C', LANGUAGE: '',
    GIT_CONFIG_COUNT: String(settings.length), ...Object.fromEntries(settings.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])) } };
}
