import { isAbsolute, join } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const port = args.length === 4 && args[0] === '--data-dir' && args[2] === '--port' ? Number(args[3]) : NaN;
if (!isAbsolute(args[1] ?? '') || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: node scripts/start-team-coordinator-hosted.mjs --data-dir <absolute-directory> --port <1-65535>');
  process.exitCode = 2;
} else if (process.platform === 'win32') {
  console.error('Hosted coordinator requires Linux file permissions.');
  process.exitCode = 2;
} else if (process.env.BRANCHLOOM_COORDINATOR_FLOCK !== '1') {
  process.umask(0o077);
  const child = spawn('/usr/bin/flock', ['-F', '-n', '-x', join(args[1], '.coordinator.lock'),
    process.execPath, fileURLToPath(import.meta.url), ...args], {
    stdio: 'inherit', detached: true, env: { ...process.env, BRANCHLOOM_COORDINATOR_FLOCK: '1' },
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
  child.once('error', () => { console.error('Hosted coordinator lock could not start.'); process.exitCode = 1; });
  child.once('exit', (code) => { process.exitCode = code ?? 1; });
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
