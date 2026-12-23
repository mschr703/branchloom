import type { PageWindowAPI } from '../shared/page-window';
import type { StudioAPI } from '../shared/types';

declare global {
  interface Window { studio: StudioAPI; /** Only in the window that shows the page of one card. */ pageWindow?: PageWindowAPI }
}

export {};
