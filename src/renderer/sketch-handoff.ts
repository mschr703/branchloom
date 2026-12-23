import { createContext } from 'react';
import type { SketchRequest } from './chat-sketch-layout';

/** One drawing on its way from a team conversation to the whiteboard of the same project. */
export const SketchHandoff = createContext<{
  sketch: SketchRequest | null;
  show: (sketch: SketchRequest) => void;
  close: () => void;
} | null>(null);
