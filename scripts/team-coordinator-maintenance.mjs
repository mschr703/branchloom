import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const usage = 'Usage: team:coordinator:maintenance -- backup --data-dir <absolute> --out-dir <absolute> | verify --file <absolute> | restore --file <absolute> --target-dir <new-absolute-directory> | full-backup --data-dir <absolute> --out-dir <absolute> | full-verify --bundle-dir <absolute> | full-restore --bundle-dir <absolute> --target-dir <new-absolute-directory>';
const [action, ...args] = process.argv.slice(2);
const expected = action === 'backup' || action === 'full-backup' ? ['--data-dir', '--out-dir']
  : action === 'verify' ? ['--file']
    : action === 'restore' ? ['--file', '--target-dir']
      : action === 'full-verify' ? ['--bundle-dir']
        : action === 'full-restore' ? ['--bundle-dir', '--target-dir'] : null;
const values = new Map();
for (let index = 0; index < args.length; index += 2) {
  if (typeof args[index] === 'string' && typeof args[index + 1] === 'string' && !values.has(args[index]))
    values.set(args[index], args[index + 1]);
}
if (!expected || args.length !== expected.length * 2 || values.size !== expected.length
  || expected.some((key) => !values.has(key))) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    if (action.startsWith('full-') && process.platform === 'win32') throw new Error('Full hosted maintenance requires Linux.');
    if (action === 'full-backup' && process.env.BRANCHLOOM_MAINTENANCE_FLOCK !== '1') {
      if (!isAbsolute(values.get('--data-dir'))) throw new Error('Hosted data directory must be absolute.');
      process.umask(0o077);
      const lock = join(values.get('--data-dir'), '.coordinator.lock');
      const child = spawnSync('/usr/bin/flock', ['-F', '-n', '-x', lock, process.execPath,
        fileURLToPath(import.meta.url), action, ...args], {
        stdio: 'inherit', env: { ...process.env, BRANCHLOOM_MAINTENANCE_FLOCK: '1' },
      });
      process.exitCode = child.status ?? 1;
    } else {
    const require = createRequire(import.meta.url);
    const { createCoordinatorDatabaseBackup, verifyCoordinatorDatabaseBackup,
      restoreCoordinatorDatabaseBackup } = require('../dist-main/main/team-coordinator-backup.js');
    const { createOfflineHostedBundle, verifyOfflineHostedBundle,
      restoreOfflineHostedBundle } = require('../dist-main/main/team-coordinator-full-backup.js');
    const result = action === 'backup'
      ? await createCoordinatorDatabaseBackup({ dataDirectory: values.get('--data-dir'), backupDirectory: values.get('--out-dir') })
      : action === 'verify' ? await verifyCoordinatorDatabaseBackup(values.get('--file'))
        : action === 'restore' ? await restoreCoordinatorDatabaseBackup({ backupFile: values.get('--file'), targetDirectory: values.get('--target-dir') })
          : action === 'full-backup' ? await createOfflineHostedBundle({ dataDirectory: values.get('--data-dir'), backupDirectory: values.get('--out-dir') })
            : action === 'full-verify' ? await verifyOfflineHostedBundle(values.get('--bundle-dir'))
              : await restoreOfflineHostedBundle({ bundleDirectory: values.get('--bundle-dir'), targetDirectory: values.get('--target-dir') });
    console.log(JSON.stringify({ action, location: result.file ?? result.directory, bytes: result.bytes,
      sha256: result.sha256, ...(result.fileCount === undefined ? {} : { fileCount: result.fileCount }),
      ...(result.hashScope === undefined ? {} : { hashScope: result.hashScope }) }));
    }
  } catch {
    console.error('Coordinator database maintenance failed. The source and existing target were not overwritten.');
    process.exitCode = 1;
  }
}
