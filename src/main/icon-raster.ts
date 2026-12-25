import { randomUUID } from 'node:crypto';
import { BrowserWindow, session } from 'electron';

const FAILED = 'Das Bild ließ sich nicht erstellen.', PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), START = 'data:image/png;base64,';
/** Runs in the hidden page. */
const draw = (svg: string, side: number) => `new Promise((done, fail) => {
  const image = new Image(), canvas = document.createElement('canvas');
  canvas.width = canvas.height = ${side};
  image.onerror = () => fail(new Error('The drawing cannot be shown.'));
  image.onload = () => { try { canvas.getContext('2d').drawImage(image, 0, 0, ${side}, ${side}); done(canvas.toDataURL('image/png')); } catch (reason) { fail(reason); } };
  image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg)});
})`;

/** Turns a checked drawing into a PNG without a background. The browser of the app draws it, in a window without a network. */
export async function rasterIcon(svg: string, side: number, wait = 10_000): Promise<Buffer> {
  const own = session.fromPartition(`branchloom-icon-${randomUUID()}`);
  own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  own.setPermissionCheckHandler(() => false);
  own.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith('data:') }));
  const window = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, disableDialogs: true } });
  let timer: NodeJS.Timeout | undefined;
  try {
    const page = async () => { await window.webContents.loadURL('about:blank'); return window.webContents.executeJavaScript(draw(svg, side)) as Promise<unknown>; };
    const url = await Promise.race([page(), new Promise<never>((_done, fail) => { timer = setTimeout(() => fail(new Error(FAILED)), wait); })]);
    const png = typeof url === 'string' && url.startsWith(START) ? Buffer.from(url.slice(START.length), 'base64') : null;
    if (!png?.subarray(0, PNG.length).equals(PNG)) throw new Error(FAILED);
    return png;
  } finally {
    clearTimeout(timer);
    if (!window.isDestroyed()) window.destroy();
  }
}
