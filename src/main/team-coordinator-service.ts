import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { StudioStore } from './store';
import { TeamCoordinatorHttp } from './team-coordinator-http';
import { assertHostedOwnerSecret } from './team-hosted-owner-secret';

let openServices = 0;
let previousUmask: number | null = null;

function holdPrivateUmask(): () => void {
  if (process.platform === 'win32') return () => undefined;
  if (openServices++ === 0) previousUmask = process.umask(0o077);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--openServices === 0 && previousUmask !== null) {
      process.umask(previousUmask);
      previousUmask = null;
    }
  };
}

function privateExistingFile(file: string): void {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Coordinator SQLite path must be a regular file.');
    chmodSync(file, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Local development bootstrap for the future standalone coordinator. Never binds a public interface. */
export async function startLoopbackTeamCoordinator(dataDirectory: string, port = 0, hostedAccountsRequired = false): Promise<{
  address: string;
  close: () => Promise<void>;
}> {
  if (!isAbsolute(dataDirectory)) throw new Error('Coordinator data directory must be absolute.');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid coordinator port.');
  const releaseUmask = holdPrivateUmask();
  let store: StudioStore | null = null;
  try {
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      const directory = lstatSync(dataDirectory);
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Coordinator data path must be a directory.');
      chmodSync(dataDirectory, 0o700);
      for (const suffix of ['', '-wal', '-shm']) privateExistingFile(join(dataDirectory, `team.sqlite${suffix}`));
    }
    store = new StudioStore(join(dataDirectory, 'team.sqlite'));
    if (hostedAccountsRequired && !store.db.prepare(`SELECT 1 FROM team_members member
      JOIN hosted_accounts account ON account.id = member.hosted_account_id
      WHERE member.role = 'owner' AND member.revoked_at IS NULL AND account.disabled_at IS NULL LIMIT 1`).get()) {
      throw new Error('Hosted coordinator needs an offline owner bootstrap.');
    }
    if (hostedAccountsRequired) assertHostedOwnerSecret(store.db, join(dataDirectory, 'owner-bootstrap.secret'));
    // The coordinator cannot run a CLI or start a card agent until a separate worker protocol exists.
    const coordinator = new TeamCoordinatorHttp(store, undefined, Date.now, undefined,
      async () => { throw new Error('This coordinator has no server agent worker.'); }, hostedAccountsRequired);
    const address = await coordinator.start(port, '127.0.0.1');
    const activeStore = store;
    return { address, close: async () => {
      try { await coordinator.close(); }
      finally { try { activeStore.close(); } finally { releaseUmask(); } }
    } };
  } catch (error) {
    try { store?.close(); } finally { releaseUmask(); }
    throw error;
  }
}

/** Fixed loopback port for a future private TLS proxy; no public bind or implicit bootstrap. */
export function startHostedLoopbackTeamCoordinator(dataDirectory: string, port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Hosted coordinator needs a fixed loopback port.');
  return startLoopbackTeamCoordinator(dataDirectory, port, true);
}
