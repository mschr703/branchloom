/** From this build on, the Windows console marks a wrapped line. Windows 10 sends a real line break instead,
 * so the terminal must join those lines itself and leave them alone when its width changes. */
const MARKS_WRAPPED_LINES = 21376;

/** The terminal option for an older Windows console, or nothing where the usual line handling is right. */
export function olderWindowsConsole() {
  const buildNumber = window.studio?.windowsBuild?.();
  return buildNumber && buildNumber < MARKS_WRAPPED_LINES ? { windowsPty: { backend: 'conpty' as const, buildNumber } } : {};
}
