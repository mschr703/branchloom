import { execFileSync, spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const buildScript = join(__dirname, 'build.mjs');
const previewScript = join(__dirname, 'preview.mjs');
const impeccableBin = join(
  websiteRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'impeccable.cmd' : 'impeccable',
);

const PUBLIC_ROUTES = [
  '/',
  '/multi-agent-orchestration/',
  '/team-collaboration/',
  '/integrations/codex/',
  '/integrations/claude-code/',
  '/download/',
  '/docs/',
  '/compare/',
];

async function main() {
  console.log('1. Building isolated preview output (dist-preview/) for DOM-based Impeccable audit...');
  execFileSync(process.execPath, [buildScript, '--mode=preview'], {
    cwd: websiteRoot,
    stdio: 'inherit',
  });

  const port = Number(process.env.IMPECCABLE_PORT || 4191);
  const server = spawn(process.execPath, [previewScript], {
    cwd: websiteRoot,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Preview server startup timeout')), 8000);
    server.stdout.on('data', (chunk) => {
      if (chunk.toString('utf8').includes('listening at')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    server.on('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`Preview server exited early with code ${code}`));
    });
  });

  let failures = 0;
  try {
    console.log(`2. Running full browser DOM-based Impeccable audit across all ${PUBLIC_ROUTES.length} routes...`);
    for (const route of PUBLIC_ROUTES) {
      const targetUrl = `http://127.0.0.1:${port}${route}`;
      console.log(`--- IMPECCABLE DOM: ${route} ---`);
      try {
        execFileSync(impeccableBin, ['detect', targetUrl], {
          cwd: websiteRoot,
          stdio: 'inherit',
          shell: process.platform === 'win32',
        });
      } catch {
        failures += 1;
      }
    }
  } finally {
    server.kill();
  }

  if (failures > 0) {
    console.error(`DOM-based Impeccable audit failed on ${failures} of ${PUBLIC_ROUTES.length} routes.`);
    process.exit(1);
  }
  console.log(`Full browser DOM-based Impeccable audit passed on all ${PUBLIC_ROUTES.length} routes (0 anti-patterns).`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
