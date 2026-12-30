import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { closeQuestion } from '../shared/close-question';

const PAGE_MS = 3_000;

export interface ClosingServices {
  /** The agents that end together with the app. */
  agents(): number;
  ask(agents: number): Promise<boolean>;
  /** Ends them and lets the team know. */
  end(): Promise<void>;
  quit(): void;
}

/** Agents end together with the app, so closing its window asks first. Without an agent nothing is asked. */
export class AppClosing {
  private asking = false;
  private going = false;

  constructor(private readonly services: ClosingServices) {}

  /** The answer was yes. The app is on its way out. */
  get decided(): boolean { return this.going; }

  /** For a way out that made sure before that no agent runs. */
  allow(): void { this.going = true; }

  /** True: the window may close now. Otherwise the person is asked, and after a yes the app closes by itself. */
  mayClose(): boolean {
    const agents = this.going ? 0 : this.services.agents();
    if (!agents) return true;
    if (!this.asking) { this.asking = true; void this.decide(agents).finally(() => { this.asking = false; }); }
    return false;
  }

  private async decide(agents: number): Promise<void> {
    if (!await this.services.ask(agents).catch(() => false)) return;
    this.going = true;
    await this.services.end().catch(() => { /* What is left is reported after the next start. */ });
    this.services.quit();
  }
}

/**
 * Before an update closes the window: may something in it be lost? A page that hangs must not keep the update away.
 * One that waits for the answer to a question cannot say it either, and there the person is in the middle of something.
 */
export function hasUnsaved(window: BrowserWindow, questionOpen: () => boolean): Promise<boolean> {
  return new Promise(resolve => {
    const settle = (unsaved: boolean) => { clearTimeout(late); ipcMain.off('studio:unsaved-answer', answered); resolve(unsaved); };
    const answered = (event: Electron.IpcMainEvent, answer: unknown) => { if (fromPage(window, event)) settle(answer === true); };
    const late = setTimeout(() => settle(questionOpen()), PAGE_MS);
    ipcMain.on('studio:unsaved-answer', answered);
    window.webContents.send('studio:unsaved-asked');
  });
}

const fromPage = (window: BrowserWindow, { sender, senderFrame }: Electron.IpcMainEvent) =>
  !window.isDestroyed() && sender === window.webContents && senderFrame === window.webContents.mainFrame;

/**
 * The page asks in its own style and language. If it does not even begin, for example because it hangs, the system asks.
 * Otherwise a broken page could never be closed.
 */
export function askToClose(window: BrowserWindow, agents: number, questionOpen: () => boolean): Promise<boolean> {
  // The page waits for another answer. That question stands in front already.
  if (questionOpen()) return Promise.resolve(false);
  return new Promise(resolve => {
    const settle = (answer: boolean) => { clearTimeout(late); ipcMain.off('studio:close-answer', answered); resolve(answer); };
    const system = () => {
      const { title, detail, yes, no } = closeQuestion(agents, app.getLocale());
      dialog.showMessageBox(window, { type: 'question', title: 'Branchloom', message: title, detail, buttons: [yes, no], defaultId: 1, cancelId: 1, noLink: true })
        .then(({ response }) => settle(response === 0), () => settle(false));
    };
    const answered = (event: Electron.IpcMainEvent, answer: unknown) => {
      if (!fromPage(window, event)) return;
      if (typeof answer === 'boolean') settle(answer); else { clearTimeout(late); system(); }
    };
    const late = setTimeout(() => { if (!questionOpen()) system(); }, PAGE_MS);
    ipcMain.on('studio:close-answer', answered);
    window.webContents.send('studio:close-asked', agents);
  });
}
