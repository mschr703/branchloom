import { createServer, request as httpRequest } from 'node:http';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const BOARD = new RegExp(`^/v1/projects/${UUID}/board$`, 'i');
const MAX_RESPONSE = 768 * 1024;

function upstreamAddress(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Provide the local coordinator address.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The bridge accepts only a local 127.0.0.1 coordinator with a port.');
  }
  return url;
}

function allowed(method, path) {
  return method === 'GET' && (path === '/v1/instance' || path === '/v1/workspace' || BOARD.test(path)) ||
    method === 'POST' && path === '/v1/invitations/accept';
}

/** A loopback-only, bounded adapter for a private HTTPS Tailscale Serve endpoint. */
export async function createMobileBridge(coordinator, port = 8771) {
  const upstream = upstreamAddress(coordinator);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid bridge port.');
  const marker = await fetch(new URL('/v1/instance', upstream), { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  if (!marker.ok || !/^[A-Za-z0-9_-]{22}$/.test((await marker.json()).instance)) {
    throw new Error('The local coordinator is unavailable.');
  }
  const server = createServer((incoming, outgoing) => {
    const path = incoming.url ?? '';
    if (incoming.headers.origin || !allowed(incoming.method, path)) {
      outgoing.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end('{"error":"Not permitted"}');
      return;
    }
    const headers = { host: upstream.host, accept: 'application/json' };
    if (incoming.headers.authorization) headers.authorization = incoming.headers.authorization;
    if (incoming.headers['content-type']) headers['content-type'] = incoming.headers['content-type'];
    const forwarded = httpRequest({ hostname: upstream.hostname, port: upstream.port,
      path, method: incoming.method, headers, timeout: 15_000 }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE) { forwarded.destroy(); return; }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (outgoing.writableEnded) return;
        outgoing.writeHead(response.statusCode ?? 502, { 'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        outgoing.end(Buffer.concat(chunks));
      });
    });
    forwarded.on('timeout', () => forwarded.destroy(new Error('Coordinator timed out.')));
    forwarded.on('error', () => {
      if (!outgoing.writableEnded) {
        outgoing.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        outgoing.end('{"error":"Coordinator unavailable"}');
      }
    });
    incoming.pipe(forwarded);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  return { origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const coordinator = process.argv[2];
  const port = process.argv[3] ? Number(process.argv[3]) : 8771;
  if (!coordinator) {
    process.stderr.write('Usage: node scripts/mobile-team-bridge.mjs <http://127.0.0.1:coordinator-port> [bridge-port]\n');
    process.exitCode = 2;
  } else {
    createMobileBridge(coordinator, port).then(({ origin }) => {
      process.stdout.write(`Mobile bridge listening on ${origin}. Keep this terminal open while testing.\n`);
    }).catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
  }
}
