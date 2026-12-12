import { lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const values = new Map();
for (let index = 0; index < args.length; index += 2) {
  if (!args[index]?.startsWith('--') || values.has(args[index]) || args[index + 1] === undefined) {
    console.error('Invalid bootstrap arguments.'); process.exit(2);
  }
  values.set(args[index], args[index + 1]);
}
const required = ['--data-dir', '--workspace', '--project', '--owner'];
if (values.size !== required.length || required.some((key) => !values.get(key)) ||
  !isAbsolute(values.get('--data-dir') ?? '')) {
  console.error('Usage: node scripts/bootstrap-team-coordinator.mjs --data-dir <absolute-directory> --workspace <name> --project <name> --owner <name>');
  process.exit(2);
}
if (process.platform === 'win32') {
  console.error('Hosted bootstrap requires Linux file permissions.');
  process.exit(2);
}

// SQLite and its journal files must be private from their first creation.
process.umask(0o077);

let store;
try {
  const dataDirectory = values.get('--data-dir');
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const info = lstatSync(dataDirectory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid data directory.');
  const require = createRequire(import.meta.url);
  const { StudioStore } = require('../dist-main/main/store.js');
  const { bootstrapHostedWorkspace } = require('../dist-main/main/team-hosted-accounts.js');
  store = new StudioStore(join(dataDirectory, 'team.sqlite'));
  const result = bootstrapHostedWorkspace(store, { dataDirectory, workspaceName: values.get('--workspace'),
    projectName: values.get('--project'), ownerName: values.get('--owner') });
  console.log(`Hosted workspace created: ${result.workspaceId}`);
  console.log(`Empty project created: ${result.projectId}`);
  console.log(`Owner credential written to a private file: ${result.credentialFile}`);
} catch {
  console.error('Hosted bootstrap could not be completed. The database and private credential file must be inspected before retrying.');
  process.exitCode = 1;
} finally {
  store?.close();
}
