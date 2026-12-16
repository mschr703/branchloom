import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudDesktopClient } from '../../src/main/cloud-desktop-client';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';

const root = 'https://updates.example.org';
const bytes = Buffer.concat([Buffer.from([80, 75, 3, 4]), randomBytes(9_000)]);
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const coreRevision = 'a'.repeat(40);
const info = { coreRevision, apiVersion: 1, windows: { size: bytes.length, sha256: hash(bytes) } };
const folders: string[] = [];
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true });
});

function stream(data: Uint8Array[] = [bytes], headers = {}) {
  return new Response(new ReadableStream({
    start(writer) { for (const part of data) writer.enqueue(part); writer.close(); },
  }), { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(bytes.length), ...headers } });
}
async function fixture(origin: string | null = root) {
  const dir = await mkdtemp(join(tmpdir(), 'ui-package-')); folders.push(dir);
  const scope = { workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const path = join(dir, 'archive.zip');
  const input = { ...scope, coreRevision, sha256: hash(bytes), requestId: randomUUID() };
  const connection: TeamConnectionSecret = {
    workspaceId: scope.workspaceId, memberId: scope.expectedMemberId, role: 'developer',
    displayName: 'Alex', coordinatorUrl: root + '/cloud', credential: randomBytes(32).toString('base64url'),
  };
  const get = vi.fn(async () => ({ ...connection }));
  const request = vi.fn(async (url: string | URL | Request, _options?: RequestInit) =>
    String(url).endsWith('/desktop') ? stream() : Response.json(info));
  const choose = vi.fn(async () => path);
  const report = vi.fn();
  const client = new CloudDesktopClient({ get }, origin, request);
  const save = () => client.save(input, choose, report);
  return { dir, path, scope, input, connection, request, get, report, client, choose, save };
}

it('reads only a pinned, member-bound origin and ignores server links or file names', async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json({ ...info, url: 'https://other.invalid/', windows: {
    ...info.windows, url: 'https://other.invalid/', name: 'other.zip' } }));
  expect(await f.client.info(f.scope)).toEqual(info);
  expect(f.request).toHaveBeenCalledExactlyOnceWith(root + '/cloud/core-info', expect.objectContaining({
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: expect.objectContaining({ Authorization: 'Bearer ' + f.connection.credential }),
  }));
  f.request.mockClear();
  f.connection.memberId = randomUUID();
  await expect(f.client.info(f.scope)).rejects.toThrow('CLOUD_CONFLICT');
  f.connection.coordinatorUrl = 'https://unrelated.invalid/cloud';
  expect(await f.client.info(f.scope)).toBeNull();
  expect(f.request).not.toHaveBeenCalled();
  const local = await fixture(null);
  expect(await local.client.info(local.scope)).toBeNull();
  expect(local.request).not.toHaveBeenCalled();
});

it('supports a version-only server and a previous server without the endpoint', async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json({ coreRevision, apiVersion: 1 }));
  expect(await f.client.info(f.scope)).toEqual({ coreRevision, apiVersion: 1 });
  f.request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(f.client.info(f.scope)).rejects.toThrow('CLOUD_UPDATE');
  expect(f.choose).not.toHaveBeenCalled();
});

it.each([{ coreRevision: 'release' }, { apiVersion: 0 }, { windows: null },
  { windows: { ...info.windows, size: 512 * 1024 * 1024 + 1 } }, { windows: { ...info.windows, sha256: 'bad' } }])(
  'rejects invalid metadata %#', async patch => {
    const f = await fixture();
    f.request.mockResolvedValueOnce(Response.json({ ...info, ...patch }));
    await expect(f.save()).rejects.toThrow('CLOUD_UNAVAILABLE');
    expect(f.choose).not.toHaveBeenCalled();
  });

it('writes exactly the verified bytes, including a split header, and rechecks the release before publication', async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(stream([
    bytes.subarray(0, 1), bytes.subarray(1, 200), bytes.subarray(200),
  ])).mockImplementationOnce(async () => {
    expect(await readdir(f.dir)).toEqual([expect.stringMatching(/\.part$/)]);
    return Response.json(info);
  });
  expect(await f.save()).toBe('saved');
  expect(f.choose).toHaveBeenCalledExactlyOnceWith('Branchloom-Windows-aaaaaaaaaaaa.zip');
  expect(f.request.mock.calls.map(([url]) => url)).toEqual(['core-info', 'desktop', 'core-info'].map(x => root + '/cloud/' + x));
  expect(f.report).toHaveBeenLastCalledWith({ requestId: f.input.requestId, received: bytes.length, size: bytes.length });
  expect(await readdir(f.dir)).toEqual(['archive.zip']);
  expect((await readFile(f.path)).equals(bytes)).toBe(true);
});

it.each(['rewrite', 'replace'])('avoids publishing an archive after a %s during the release check', async change => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(stream())
    .mockImplementationOnce(async () => {
      const partial = join(f.dir, (await readdir(f.dir)).find(name => name.endsWith('.part'))!);
      if (change === 'replace') await rename(partial, join(f.dir, 'moved'));
      await writeFile(partial, change === 'replace' ? bytes : randomBytes(bytes.length));
      return Response.json(info);
    });
  await expect(f.save()).rejects.toThrow('CLOUD_DAMAGED');
  const result = await readdir(f.dir);
  expect(result).not.toContain('archive.zip');
  if (change === 'replace') expect(result).toHaveLength(2);
  else expect(result).toEqual([]);
});

it('does not request the archive when the destination directory is missing', async () => {
  const f = await fixture();
  f.choose.mockResolvedValueOnce(join(f.dir, 'missing', 'new.zip'));
  await expect(f.save()).rejects.toThrow('CLOUD_SAVE');
  expect(f.request).toHaveBeenCalledOnce();
});

it('keeps an existing destination intact even when another process writes during the transfer', async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockImplementationOnce(async () => {
    await writeFile(f.path, 'existing'); return stream();
  });
  await expect(f.save()).rejects.toThrow('CLOUD_EXISTS');
  await expect(f.save()).rejects.toThrow('CLOUD_EXISTS');
  expect(await readFile(f.path, 'utf8')).toBe('existing');
  expect(await readdir(f.dir)).toEqual(['archive.zip']);
  expect(f.request.mock.calls.filter(([url]) => String(url).endsWith('/desktop'))).toHaveLength(1);
});

it.each([
  () => stream([bytes.subarray(0, 4096)]),
  () => stream([bytes, Buffer.from('more')]),
  () => stream([Buffer.concat([bytes.subarray(0, 4), randomBytes(bytes.length - 4)])]),
  () => stream([bytes], { 'Content-Type': 'text/html' }),
  () => stream([bytes], { 'Content-Encoding': 'gzip' }),
  () => stream([bytes], { 'Content-Length': '1' }),
])('rejects damaged or mismatched content and removes partial files %#', async getResponse => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(getResponse());
  await expect(f.save()).rejects.toThrow('CLOUD_DAMAGED');
  expect(await readdir(f.dir)).toEqual([]);
});

it('requires a ZIP file signature even when its hash matches the metadata', async () => {
  const f = await fixture();
  const invalid = Buffer.alloc(bytes.length);
  f.input.sha256 = hash(invalid);
  f.request.mockResolvedValueOnce(Response.json({ ...info, windows: { size: invalid.length, sha256: f.input.sha256 } }))
    .mockResolvedValueOnce(stream([invalid]));
  await expect(f.save()).rejects.toThrow('CLOUD_DAMAGED');
  expect(await readdir(f.dir)).toEqual([]);
});

it('cancels the matching transfer only, prevents overlaps and never exposes a partial ZIP', async () => {
  const f = await fixture();
  let resolve!: () => void;
  const started = new Promise<void>(done => { resolve = done; });
  f.report.mockImplementation(() => resolve());
  const cancel = vi.fn();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(new Response(new ReadableStream({
    start(writer) { writer.enqueue(bytes.subarray(0, 15)); }, cancel,
  }), { headers: { 'content-type': 'application/zip', 'content-length': String(bytes.length) } }));
  const saving = f.save();
  await started;
  f.client.cancel(randomUUID());
  await expect(f.save()).rejects.toThrow('CLOUD_BUSY');
  f.client.cancel(f.input.requestId);
  expect(await saving).toBe('cancelled');
  expect(cancel).toHaveBeenCalledOnce();
  expect(await readdir(f.dir)).toEqual([]);
});

it('does not fetch an archive when a user declines, a session changes or the package has moved', async () => {
  const f = await fixture();
  expect(await f.client.save(f.input, async () => null, f.report)).toBe('cancelled');
  f.choose.mockImplementationOnce(async () => { f.connection.credential = randomBytes(32).toString('base64url'); return f.path; });
  await expect(f.save()).rejects.toThrow('CLOUD_CONFLICT');
  f.input.coreRevision = 'e'.repeat(40);
  await expect(f.save()).rejects.toThrow('CLOUD_CHANGED');
  expect(f.request.mock.calls.every(([url]) => url === root + '/cloud/core-info')).toBe(true);
  expect(await readdir(f.dir)).toEqual([]);
});

it('does not send an old credential or publish the download after a session change during transfer', async () => {
  const f = await fixture();
  f.report.mockImplementationOnce(() => { f.connection.credential = randomBytes(32).toString('base64url'); });
  await expect(f.save()).rejects.toThrow('CLOUD_CONFLICT');
  expect(f.request.mock.calls.map(([url]) => url)).toEqual([root + '/cloud/core-info', root + '/cloud/desktop']);
  expect(await readdir(f.dir)).toEqual([]);
});

it('discards an intact archive if the approved revision changes at the end of the download', async () => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(stream())
    .mockResolvedValueOnce(Response.json({ ...info, coreRevision: 'c'.repeat(40) }));
  await expect(f.save()).rejects.toThrow('CLOUD_CHANGED');
  expect(await readdir(f.dir)).toEqual([]);
});

it('cancels without sending a download request if the original page closed while choosing the destination', async () => {
  const f = await fixture();
  f.choose.mockImplementationOnce(async () => { f.client.cancel(f.input.requestId); return f.path; });
  expect(await f.save()).toBe('cancelled');
  expect(f.request).toHaveBeenCalledOnce();
  expect(await readdir(f.dir)).toEqual([]);
});

it.each([401, 403, 404, 429])('discards the file if the final server check fails with %i', async status => {
  const f = await fixture();
  f.request.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(stream())
    .mockResolvedValueOnce(new Response(null, { status }));
  await expect(f.save()).rejects.toThrow(/CLOUD_/);
  expect(await readdir(f.dir)).toEqual([]);
});
