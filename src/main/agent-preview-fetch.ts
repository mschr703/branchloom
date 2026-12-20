import { get } from 'node:http';

const limit = 500_000;
const refused = () => new Error('preview-unavailable');
interface Source {
  cardId: string; projectId: string; id: string; port: number; worktreePath: string;
  state: string; managed: boolean; url: string;
}

/** Strictly opt in to one public, non-sensitive HTML root. The caller must positively check OS listener ownership.
 * No HTTP client receives user URLs, cookies, redirect targets or authentication. Never use an external browser session. */
export async function readOfflineSource(expected: Source, verifyOwner: () => Promise<Source>,
  current: () => boolean, signal: AbortSignal): Promise<string> {
  const { port, id, cardId, projectId, worktreePath } = expected;
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535 || !worktreePath || !id || !cardId || !projectId) throw refused();
  const url = 'http://127.0.0.1:' + port + '/';
  const stillAllowed = () => { try { return !signal.aborted && current() === true; } catch { return false; } };
  const validate = (actual: Source) => {
    if (!stillAllowed() || !actual.managed || actual.state !== 'ready' || actual.url !== url ||
      actual.id !== id || actual.cardId !== cardId || actual.projectId !== projectId || actual.port !== port ||
      actual.worktreePath !== worktreePath) throw refused();
  };
  validate(expected);
  validate(await verifyOwner());
  const html = await new Promise<string>((resolve, reject) => {
    const req = get({ hostname: '127.0.0.1', port, path: '/', agent: false, signal, maxHeaderSize: 8192,
      headers: { Accept: 'text/html', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store' },
    }, response => {
      const headers = response.headers;
      const rejectResponse = () => { reject(refused()); response.destroy(); };
      if (response.statusCode !== 200 || 'set-cookie' in headers || 'location' in headers || 'refresh' in headers || 'www-authenticate' in headers ||
        headers['content-encoding'] && headers['content-encoding'] !== 'identity' ||
        !/^text\/html(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu.test(headers['content-type'] ?? '') ||
        Number(headers['content-length'] ?? 0) > limit) { rejectResponse(); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit || !stillAllowed()) { rejectResponse(); return; }
        chunks.push(chunk);
      });
      response.once('error', () => reject(refused()));
      response.once('aborted', () => reject(refused()));
      response.once('end', () => {
        if (!size || !response.complete || size > limit) { reject(refused()); return; }
        try { resolve(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
        catch { reject(refused()); }
      });
    });
    const timer = setTimeout(() => req.destroy(refused()), 6000);
    req.once('close', () => clearTimeout(timer));
    req.once('error', () => reject(refused()));
  });
  validate(await verifyOwner());
  return html;
}
