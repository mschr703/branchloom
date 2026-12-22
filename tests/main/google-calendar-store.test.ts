import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { GoogleCalendarStore, type CalendarIndex } from '../../src/main/google-calendar-store';

const directories: string[] = [];
afterEach(async () => {
  for (const dir of directories.splice(0)) {
    for (const file of await readdir(dir)) await unlink(join(dir, file));
    await rmdir(dir);
  }
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'branchloom-events-'));
  directories.push(directory);
  const secure = {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(value).reverse()),
    decryptStringAsync: vi.fn(async (data: Buffer) => ({ result: data.reverse().toString(), shouldReEncrypt: false })),
  };
  const index: CalendarIndex = {
    account: '1'.repeat(64), calendarId: 'private@group.calendar.google.com', creating: false,
    links: [{
      eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', scope: 'a'.repeat(64), copyId: 'b'.repeat(32),
      saved: { revision: 1, etag: '"3"', digest: 'c'.repeat(64), marker: 'd'.repeat(32) },
      pending: { revision: 2, digest: 'e'.repeat(64), marker: 'f'.repeat(32) }, removing: false,
    }],
  };
  return { index, directory, secure, store: new GoogleCalendarStore(directory, secure) };
}

it('persists protected receipts and pending writes across restarts without sharing account state', async () => {
  const { index, directory, secure, store } = await fixture();
  await store.save(index);
  const next = new GoogleCalendarStore(directory, secure);
  expect(await next.load(index.account)).toEqual(index);
  const other = await next.load('2'.repeat(64));
  expect(other.links).toEqual([]);
  expect(other.calendarId).toBeNull();
  const [file] = await readdir(directory);
  expect((await readFile(join(directory, file!))).toString()).not.toContain(index.calendarId);
  expect(secure.encryptStringAsync).toHaveBeenCalledOnce();
  await writeFile(join(directory, file!), await secure.encryptStringAsync(JSON.stringify(other)));
  await expect(next.load(index.account)).rejects.toMatchObject({ code: 'storage' });
});

it('leaves the previous index intact on write failure and never falls back to plaintext', async () => {
  const { index, store, secure, directory } = await fixture();
  await store.save(index);
  secure.encryptStringAsync.mockRejectedValueOnce(Error('test failure'));
  await expect(store.save({ ...index, links: [] })).rejects.toMatchObject({ code: 'storage' });
  expect(await store.load(index.account)).toEqual(index);
  expect(await readdir(directory)).toHaveLength(1);
  secure.isAsyncEncryptionAvailable.mockResolvedValue(false);
  await expect(store.load(index.account)).rejects.toMatchObject({ code: 'storage' });
  await expect(store.save(index)).rejects.toMatchObject({ code: 'storage' });
});

it('blocks invalid targets, repeated identities and unreadable state instead of starting another calendar', async () => {
  const { index, store, directory } = await fixture();
  await expect(store.load('../other')).rejects.toMatchObject({ code: 'storage' });
  await expect(store.save({ ...index, calendarId: 'primary' })).rejects.toMatchObject({ code: 'storage' });
  await expect(store.save({ ...index, links: index.links.concat(index.links) })).rejects.toMatchObject({ code: 'storage' });
  await store.save(index);
  const [file] = await readdir(directory);
  await writeFile(join(directory, file!), 'unreadable');
  await expect(store.load(index.account)).rejects.toMatchObject({ code: 'storage' });
});
