import { createRequire } from 'node:module';

const usage = 'Usage: team:coordinator:maintenance -- backup --data-dir <absolute> --out-dir <absolute> | verify --file <absolute> | restore --file <absolute> --target-dir <new-absolute-directory>';
const [action, ...args] = process.argv.slice(2);
const expected = action === 'backup' ? ['--data-dir', '--out-dir']
  : action === 'verify' ? ['--file']
    : action === 'restore' ? ['--file', '--target-dir'] : null;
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
    const require = createRequire(import.meta.url);
    const { createCoordinatorDatabaseBackup, verifyCoordinatorDatabaseBackup,
      restoreCoordinatorDatabaseBackup } = require('../dist-main/main/team-coordinator-backup.js');
    const result = action === 'backup'
      ? await createCoordinatorDatabaseBackup({ dataDirectory: values.get('--data-dir'), backupDirectory: values.get('--out-dir') })
      : action === 'verify' ? await verifyCoordinatorDatabaseBackup(values.get('--file'))
        : await restoreCoordinatorDatabaseBackup({ backupFile: values.get('--file'), targetDirectory: values.get('--target-dir') });
    console.log(JSON.stringify({ action, file: result.file, bytes: result.bytes, sha256: result.sha256 }));
  } catch {
    console.error('Coordinator database maintenance failed. The source and existing target were not overwritten.');
    process.exitCode = 1;
  }
}
