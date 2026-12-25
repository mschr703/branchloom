import { contextBridge, ipcRenderer } from 'electron';
import type { FeedbackWindowAPI, FeedbackWindowView } from '../shared/feedback-round';

const ask = <T>(name: keyof FeedbackWindowAPI, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(`feedback-window:${name}`, ...args) as Promise<T>;
const feedbackWindow: FeedbackWindowAPI = {
  view: () => ask('view'),
  onView: callback => {
    const listener = (_event: unknown, view: FeedbackWindowView) => callback(view);
    ipcRenderer.on('feedback-window:changed', listener);
    return () => ipcRenderer.removeListener('feedback-window:changed', listener);
  },
  microphone: state => ask('microphone', state),
  piece: (from, until, wav) => ask('piece', from, until, wav),
  photo: () => ask('photo'),
  pause: () => ask('pause'),
  resume: () => ask('resume'),
  finish: () => ask('finish'),
  move: (x, y) => ask('move', x, y),
  picture: () => ask('picture'),
  hold: on => ask('hold', on),
  draw: () => ask('draw'),
  drawn: png => ask('drawn', png),
};

contextBridge.exposeInMainWorld('feedbackWindow', feedbackWindow);
