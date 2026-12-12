import { isAbsolute } from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const port = args.length === 4 && args[0] === '--data-dir' && args[2] === '--port' ? Number(args[3]) : NaN;
if (!isAbsolute(args[1] ?? '') || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: node scripts/start-team-coordinator-hosted.mjs --data-dir <absolute-directory> --port <1-65535>');
  process.exitCode = 2;
} else if (process.platform === 'win32') {
  console.error('Hosted coordinator requires Linux file permissions.');
  process.exitCode = 2;
} else {
  try {
    const require = createRequire(import.meta.url);
    const { startHostedLoopbackTeamCoordinator } = require('../dist-main/main/team-coordinator-service.js');
    const service = await startHostedLoopbackTeamCoordinator(args[1], port);
    console.log(`Hosted coordinator bound to loopback port ${port}.`);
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
    console.error('Hosted coordinator could not start.');
    process.exitCode = 1;
  }
}
