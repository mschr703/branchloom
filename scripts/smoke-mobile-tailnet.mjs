import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createMobileBridge } from './mobile-team-bridge.mjs';

const PORT = 8444;
const run = (...args) => execFileSync('tailscale', args, { encoding: 'utf8', timeout: 15_000 });
const close = (server) => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));

async function main() {
  const existing = JSON.parse(run('serve', 'status', '--json'));
  if (existing.TCP?.[PORT] || Object.keys(existing.Web ?? {}).some((key) => key.endsWith(`:${PORT}`))) {
    throw new Error('The proposed Tailscale Serve test port is already in use; no route was changed.');
  }
  const status = JSON.parse(run('status', '--json'));
  const dns = String(status.Self?.DNSName ?? '').replace(/\.$/, '');
  if (!dns || !dns.endsWith('.ts.net')) throw new Error('Tailscale DNS is unavailable.');
  const marker = randomBytes(16).toString('base64url');
  let upstreamPort = 0;
  const upstream = createServer((request, response) => {
    if (request.url !== '/v1/instance' || request.headers.host !== `127.0.0.1:${upstreamPort}`) {
      response.writeHead(421).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ instance: marker }));
  });
  let bridge = null;
  let served = false;
  try {
    await new Promise((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', () => { upstream.off('error', reject); resolve(); });
    });
    upstreamPort = upstream.address().port;
    bridge = await createMobileBridge(`http://127.0.0.1:${upstreamPort}`, 0);
    run('serve', '--bg', `--https=${PORT}`, bridge.origin);
    served = true;
    let response;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        response = await fetch(`https://${dns}:${PORT}/v1/instance`, {
          redirect: 'error', signal: AbortSignal.timeout(5_000),
        });
        if (response.ok) break;
      } catch { /* Wait for the tailnet route to become ready. */ }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    if (!response?.ok || (await response.json()).instance !== marker) {
      throw new Error('Tailnet HTTPS did not reach the exact local coordinator through the bridge.');
    }
    process.stdout.write('Mobile tailnet HTTPS bridge smoke passed with synthetic data.\n');
  } finally {
    if (served) run('serve', `--https=${PORT}`, 'off');
    await bridge?.close();
    if (upstream.listening) await close(upstream);
  }
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
