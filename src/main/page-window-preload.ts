import { contextBridge, ipcRenderer } from 'electron';
import type { PageWindowAPI } from '../shared/page-window';
import type { BrowserTabState } from '../shared/types';

const ask = <T>(name: keyof PageWindowAPI, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(`page-window:${name}`, ...args) as Promise<T>;
const pageWindow: PageWindowAPI = {
  state: () => ask('state'),
  onState: callback => {
    const listener = (_event: unknown, state: BrowserTabState) => callback(state);
    ipcRenderer.on('page-window:changed', listener);
    return () => ipcRenderer.removeListener('page-window:changed', listener);
  },
  open: address => ask('open', address),
  back: () => ask('back'),
  forward: () => ask('forward'),
  reload: () => ask('reload'),
  setBounds: bounds => ask('setBounds', bounds),
  setVisible: visible => ask('setVisible', visible),
};

contextBridge.exposeInMainWorld('pageWindow', pageWindow);
