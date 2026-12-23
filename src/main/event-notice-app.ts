import { Notification, type BrowserWindow } from 'electron';
import { EventNotices } from './event-notices';
import type { StudioStore } from './store';

const KEEP = 20;

/** Connects the event notices with Windows and with the open window. */
export function createEventNotices(store: StudioStore, directory: string, current: () => BrowserWindow | null | undefined): EventNotices {
  // A collected notification loses its click. Windows can still show it in its own list after it closed.
  const kept: Notification[] = [];
  const page = () => { const window = current(); return window && !window.isDestroyed() ? window : null; };
  return new EventNotices(store, directory, {
    focused: () => page()?.isFocused() === true,
    signal: (value) => page()?.webContents.send('studio:event-notice', value),
    notify(text, open, done) {
      if (!Notification.isSupported()) return done(false);
      // The window plays the chosen sound. A second one from the system would repeat the notice.
      const notification = new Notification({ ...text, silent: true });
      kept.push(notification);
      if (kept.length > KEEP) kept.shift();
      notification.once('show', () => done(true));
      notification.once('failed', () => done(false));
      notification.once('click', () => {
        const window = page();
        if (!window) return;
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
        window.webContents.send('studio:open-event-notice', open);
      });
      notification.show();
    },
  });
}
