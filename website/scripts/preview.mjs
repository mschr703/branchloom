import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const distDir = resolve(websiteRoot, process.env.PREVIEW_DIST || 'dist-preview');
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

if (!existsSync(distDir)) {
  console.error(`Preview directory missing: ${distDir}. Run "npm run build:preview" first.`);
  process.exit(1);
}

function resolveRequest(urlPathname) {
  const decoded = decodeURIComponent(urlPathname.split('?')[0]);
  const safePath = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = resolve(distDir, `.${safePath}`);
  if (!candidate.startsWith(distDir)) return { type: 'not-found' };

  // Canonical trailing-slash 301 redirect for directory routes (e.g. /download -> /download/)
  if (
    decoded !== '/' &&
    !decoded.endsWith('/') &&
    existsSync(candidate) &&
    statSync(candidate).isDirectory() &&
    existsSync(join(candidate, 'index.html'))
  ) {
    return { type: 'redirect', location: `${decoded}/` };
  }

  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    const indexCandidate = join(candidate, 'index.html');
    if (existsSync(indexCandidate)) return { type: 'file', filePath: indexCandidate };
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return { type: 'file', filePath: candidate };
  }
  return { type: 'not-found' };
}

const server = createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', `http://${host}:${port}`).pathname;
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const resolved = resolveRequest(pathname);
  if (resolved.type === 'redirect') {
    res.writeHead(301, { Location: resolved.location });
    res.end();
    return;
  }

  if (resolved.type !== 'file') {
    const notFoundPath = join(distDir, '404.html');
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    if (existsSync(notFoundPath)) {
      createReadStream(notFoundPath).pipe(res);
    } else {
      res.end('Not Found');
    }
    return;
  }

  const filePath = resolved.filePath;

  const mime = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
  };
  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(`Branchloom local website preview listening at http://${host}:${port}/`);
  console.log('Bound strictly to localhost (127.0.0.1). Press Ctrl+C to stop.');
});
