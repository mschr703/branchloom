import { isAbsolute } from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--data-dir' || !isAbsolute(args[1])) {
  console.error('Usage: npm run team:coordinator:local -- --data-dir <absolute-private-directory>');
  process.exitCode = 2;
} else {
  try {
    const require = createRequire(import.meta.url);
    const { startLoopbackTeamCoordinator } = require('../dist-main/main/team-coordinator-service.js');
    const service = await startLoopbackTeamCoordinator(args[1]);
    console.log(`Local team coordinator: ${service.address}`);
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try { await service.close(); }
      catch { process.exitCode = 1; }
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch {
    console.error('Local team coordinator could not start.');
    process.exitCode = 1;
  }
}
