import type { BrowserBounds, BrowserTabState } from './types';

/** `open` moves the page of a card to a window of its own, `dock` brings it back. */
export interface CardPageWindowInput { cardId: string; action: 'open' | 'focus' | 'dock' }

/** All that such a window can do. It reaches its one page and nothing else of the app. */
export interface PageWindowAPI {
  state(): Promise<BrowserTabState>;
  onState(callback: (state: BrowserTabState) => void): () => void;
  /** Without an address the card decides what to show. */
  open(address: string | null): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  setBounds(bounds: BrowserBounds): Promise<void>;
  setVisible(visible: boolean): Promise<void>;
}
