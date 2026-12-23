/** Windows passes a start on as one line of at most 32,767 characters, the end mark included. */
const LINE_LIMIT = 32_766;

/** The length inside quotation marks on Windows: every quotation mark counts twice, and so do backslashes in front of it or at the end. */
export function quotedLength(text: string): number {
  let length = text.length;
  for (const { 0: found, index } of text.matchAll(/\\+|"/g)) {
    const next = text[index + found.length];
    if (found === '"' || next === '"' || next === undefined) length += found.length;
  }
  return length;
}

/** How many characters are too many to start this program. Elsewhere a line can be far longer than any task. */
export function commandLineSurplus(executable: string, args: readonly string[], platform: NodeJS.Platform = process.platform): number {
  if (platform !== 'win32') return 0;
  // Two quotation marks and a space around each one, but no space at the end.
  return Math.max(0, [executable, ...args].reduce((sum, arg) => sum + quotedLength(arg) + 3, -1) - LINE_LIMIT);
}
