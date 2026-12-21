import { fileURLToPath } from 'node:url';
import './forge-plist.mjs';

// Start the CLI subcommand in this process. A --import preload would also
// run in every native rebuild worker, from an unrelated temporary directory.
const command = process.argv[2];
if (command !== 'package' && command !== 'make') throw new Error('Expected package or make');
const cli = new URL(`../node_modules/@electron-forge/cli/dist/electron-forge-${command}.js`, import.meta.url);
process.argv.splice(1, 2, fileURLToPath(cli), '--platform=win32');
await import(cli.href);
