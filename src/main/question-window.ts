import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, screen, type Rectangle } from 'electron';
import { checkedQuestion, type Question } from '../shared/question';

const WIDTH = 440, MIN_HEIGHT = 120, READY_MS = 3_000;

/** Centered over the app and never outside the screen it stands on. */
export function questionBounds(over: Rectangle, area: Rectangle, height: number): Rectangle {
  const wide = Math.min(WIDTH, area.width), high = Math.min(Math.max(height, MIN_HEIGHT), Math.floor(area.height * 0.8));
  const within = (value: number, from: number, room: number) => Math.round(Math.min(Math.max(value, from), from + Math.max(room, 0)));
  return { width: wide, height: high, x: within(over.x + (over.width - wide) / 2, area.x, area.width - wide),
    y: within(over.y + (over.height - high) / 2, area.y, area.height - high) };
}

/** Shows one question in the style of the app. Null: the window did not come up, so nobody was asked. */
function show(parent: BrowserWindow, question: Question): Promise<boolean | null> {
  return new Promise(resolve => {
    const over = parent.getBounds(), { workArea } = screen.getDisplayMatching(over);
    // On macOS a modal window hangs from the title bar as a sheet. The page is blocked there anyway.
    const window = new BrowserWindow({ parent, modal: process.platform !== 'darwin', show: false, frame: false, resizable: false, minimizable: false,
      maximizable: false, fullscreenable: false, skipTaskbar: true, title: 'Branchloom', backgroundColor: question.look.surface,
      ...questionBounds(over, workArea, MIN_HEIGHT), webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
    const { webContents } = window;
    let shown = false;
    const settle = (answer: boolean | null) => {
      clearTimeout(late); resolve(answer);
      if (!window.isDestroyed()) window.destroy();
    };
    const late = setTimeout(() => { if (!shown) settle(null); }, READY_MS);
    window.removeMenu();
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', event => event.preventDefault());
    webContents.on('did-navigate-in-page', (_event, url) => {
      const { hash } = new URL(url);
      if (shown && (hash === '#yes' || hash === '#no')) settle(hash === '#yes');
    });
    webContents.on('render-process-gone', () => settle(shown ? false : null));
    // Closed from outside, for example with the app.
    window.on('closed', () => settle(false));
    const query = { question: JSON.stringify(question) };
    const loading = !app.isPackaged && process.env.JARVIS_STUDIO_DEV_SERVER === '1'
      ? webContents.loadURL(`http://127.0.0.1:5181/question.html?${new URLSearchParams(query)}`)
      : window.loadFile(join(__dirname, '../../dist/renderer/question.html'), { query });
    loading.then(() => webContents.executeJavaScript(
      // The height the text needs, not the one this window still has.
      `document.fonts.ready.then(() => { const { style } = document.body.firstElementChild; style.maxHeight = 'none'; const height = document.body.firstElementChild.offsetHeight; style.maxHeight = ''; return height; })`)).then((height: number) => {
      if (window.isDestroyed()) return;
      window.setBounds(questionBounds(over, workArea, height));
      shown = true;
      window.show(); window.focus(); webContents.focus();
    }).catch(() => settle(null));
  });
}

/** The page waits for the answer, so every way out of here has to give one. Returns whether a question is open right now. */
export function answerQuestions(asking: () => BrowserWindow | null): () => boolean {
  let open = false;
  ipcMain.on('studio:question', (event, input: unknown) => {
    const parent = asking();
    if (!parent || parent.isDestroyed() || event.sender !== parent.webContents || event.senderFrame !== parent.webContents.mainFrame || open) {
      event.returnValue = false; return;
    }
    open = true;
    void (async () => {
      const question = checkedQuestion(input);
      const answer = await show(parent, question);
      if (answer !== null) return answer;
      const { response } = await dialog.showMessageBox(parent, { type: 'question', title: 'Branchloom', message: question.title, detail: question.detail,
        buttons: [question.yes, question.no], defaultId: question.danger ? 1 : 0, cancelId: 1, noLink: true });
      return response === 0;
    })().catch(() => null).then(answer => { open = false; if (!event.sender.isDestroyed()) event.returnValue = answer; });
  });
  return () => open;
}
