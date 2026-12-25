import { beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ windows: [] as { options: Electron.BrowserWindowConstructorOptions; code: string; destroyed: boolean }[], partitions: [] as string[], blocked: [] as boolean[], page: async (_code: string): Promise<unknown> => null }));
vi.mock('electron', () => ({
  session: { fromPartition: (name: string) => {
    electron.partitions.push(name);
    return { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), webRequest: { onBeforeRequest: (handler: (details: { url: string }, answer: (result: { cancel: boolean }) => void) => void) => {
      for (const url of ['https://example.com/a.png', 'file:///etc/passwd', 'data:image/svg+xml,x']) handler({ url }, ({ cancel }) => electron.blocked.push(cancel));
    } } };
  } },
  BrowserWindow: class {
    private readonly own = { options: {}, code: '', destroyed: false };
    constructor(options: object) { this.own.options = options; electron.windows.push(this.own); }
    webContents = { loadURL: async (url: string) => { if (url !== 'about:blank') throw new Error('Unexpected page'); }, executeJavaScript: (code: string) => { this.own.code = code; return electron.page(code); } };
    isDestroyed() { return this.own.destroyed; }
    destroy() { this.own.destroyed = true; }
  },
}));
import { rasterIcon } from '../../src/main/icon-raster';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), url = (bytes: Buffer) => `data:image/png;base64,${bytes.toString('base64')}`;
beforeEach(() => { electron.windows.length = 0; electron.partitions.length = 0; electron.blocked.length = 0; electron.page = async () => url(png); });

it('draws in a hidden window that reaches nothing and is gone afterwards', async () => {
  expect(await rasterIcon("<svg id='a'/>", 512)).toEqual(png);
  const [window] = electron.windows;
  expect(window!.options).toMatchObject({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  expect(window!.code).toContain(JSON.stringify("<svg id='a'/>"));
  expect(window!.code).toContain('512');
  expect(window!.destroyed).toBe(true);
  // Its session has a name of its own and is not kept.
  await rasterIcon('<svg/>', 512);
  expect(new Set(electron.partitions).size).toBe(2);
  expect(electron.partitions.some(name => name.startsWith('persist:'))).toBe(false);
  expect(electron.blocked.slice(0, 3)).toEqual([true, true, false]);
});

it('closes the window also when nothing useful comes back', async () => {
  electron.page = async () => { throw new Error('Broken drawing'); };
  await expect(rasterIcon('<svg/>', 512)).rejects.toThrow('Broken drawing');
  electron.page = async () => 'data:,';
  await expect(rasterIcon('<svg/>', 512)).rejects.toThrow('Das Bild ließ sich nicht erstellen.');
  electron.page = async () => url(Buffer.from('no picture'));
  await expect(rasterIcon('<svg/>', 512)).rejects.toThrow('Das Bild ließ sich nicht erstellen.');
  electron.page = () => new Promise(() => {});
  await expect(rasterIcon('<svg/>', 512, 20)).rejects.toThrow('Das Bild ließ sich nicht erstellen.');
  expect(electron.windows.map(({ destroyed }) => destroyed)).toEqual([true, true, true, true]);
});
