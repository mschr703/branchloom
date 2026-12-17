import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeTeamTailnet, testTailnetListener } from '../../src/main/team-review-tailnet';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { StudioStore } from '../../src/main/store';

const address = '100.66.77.88';
const origin = 'http://' + address + ':54321';
const status = { BackendState: 'Running', Self: { TailscaleIPs: [address] }, User: { name: 'synthetic-only' } };
afterEach(() => { vi.restoreAllMocks(); });

describe('device connection check', () => {
  it('only reports state and distinguishes a missing CLI, stopped daemon and unassigned address', async () => {
    expect(await probeTeamTailnet(async () => null)).toBe('missing');
    expect(await probeTeamTailnet(async () => { throw new Error('private command output'); })).toBe('unavailable');
    expect(await probeTeamTailnet(async () => ({ status: null, addresses: [] }))).toBe('unavailable');
    for (const raw of [{ ...status, BackendState: 'Stopped' }, { ...status, BackendState: 'NeedsLogin' },
      { ...status, Self: { ...status.Self, Online: false } }, { ...status, Self: {} }]) {
      expect(await probeTeamTailnet(async () => ({ status: raw, addresses: [address] }))).toBe('disconnected');
    }
    expect(await probeTeamTailnet(async () => ({ status, addresses: ['100.67.11.20'] }))).toBe('disconnected');
    expect(await probeTeamTailnet(async () => ({ status, addresses: [address] }))).toBe('ready');
  });

  it('tests only the active device listener and refuses any other URL or address', async () => {
    const currentAddress = vi.fn(async () => address);
    const health = vi.fn(async (_url: URL) => true);
    for (const invalid of [null, 'bad', 'http://127.0.0.1:8080', 'http://192.168.10.1:8080', 'http://100.66.77.80:8080',
      'https://100.66.77.88:8080', 'http://example.invalid:54321', origin + '/other', origin + '?x', origin + '#abc']) {
      expect(await testTailnetListener(async () => invalid, currentAddress, health)).toBe(false);
    }
    expect(health).not.toHaveBeenCalled();
    expect(await testTailnetListener(async () => origin, currentAddress, health)).toBe(true);
    expect(health).toHaveBeenCalledExactlyOnceWith(new URL('/v1/health', origin));
    const read = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(origin).mockResolvedValueOnce(origin).mockResolvedValue(null);
    expect(await testTailnetListener(read, currentAddress, health)).toBe(false);
    expect(await testTailnetListener(async () => origin, currentAddress, async () => { throw new Error('offline'); })).toBe(false);
  });

  it('creates no invitation if the listener changes or stops during the final address check', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-device-test-'));
    const store = new StudioStore(join(root, 'test.sqlite'));
    const secure = {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from('sealed:' + value),
      decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
    };
    vi.spyOn(TeamCoordinatorHttp.prototype, 'start').mockImplementation(async (_port, ip = '127.0.0.1') => 'http://' + ip + ':54321');
    const read = vi.fn(async () => address);
    const host = new TeamLocalService(store, new TeamConnectionStore(root, secure), read, undefined, 60_000);
    try {
      const projectId = store.createProject({ name: 'Fixture', path: root }).id;
      await host.create({ projectId, workspaceName: 'Local team', ownerName: 'Owner' });
      await host.enableTailnet(projectId);
      read.mockResolvedValueOnce('100.66.77.89');
      await expect(host.invite(projectId, 'editor', 'tailnet')).rejects.toThrow('Check Tailscale');
      let finish!: (value: string) => void;
      read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const invite = host.invite(projectId, 'editor', 'tailnet');
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      await host.disableTailnet(projectId);
      finish(address);
      await expect(invite).rejects.toThrow('Check Tailscale');
      expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_member_invites').get()).toEqual({ count: 0 });
    } finally { await host.close(); store.close(); rmSync(root, { force: true, recursive: true }); }
  });
});
