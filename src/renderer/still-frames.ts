/** Things that travel leave their place for a moment. A frame around them that starts to scroll for that long gets a scrollbar,
 * and everything in it jumps aside and back. A frame that scrolls anyway keeps its scrollbar.
 * Call this before anything moves, because it asks whether the frame scrolls at rest. */
export function keepFrameStill(frame: HTMLElement, options: KeyframeAnimationOptions) {
  const held = {
    ...(frame.scrollWidth <= frame.clientWidth && { overflowX: 'hidden' }),
    ...(frame.scrollHeight <= frame.clientHeight && { overflowY: 'hidden' }),
  };
  if (Object.keys(held).length) frame.animate([held, held], options);
}
