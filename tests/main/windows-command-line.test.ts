import { describe, expect, it } from 'vitest';
import { rejectedBeforeLaunch } from '../../src/main/local-launch-observations';
import { commandLineSurplus, quotedLength } from '../../src/main/windows-command-line';

/** The way Node and node-pty put one argument between quotation marks on Windows. */
function quoted(text: string): string {
  let result = '"', backslashes = 0;
  for (const sign of text) {
    if (sign === '\\') { backslashes++; continue; }
    result += '\\'.repeat(sign === '"' ? backslashes * 2 + 1 : backslashes) + sign;
    backslashes = 0;
  }
  return result + '\\'.repeat(backslashes * 2) + '"';
}

describe('length of a start on Windows', () => {
  it.each(['', 'Plant beans', '"', 'say "beans"', '\\"', 'C:\\garden\\', 'C:\\garden\\bed 1', '\\\\"\\', '\\n "a\\\\" \\\\b\\', 'Beet 🌱 "Süd"\n'])('counts %j as Windows does', (text) => {
    expect(quotedLength(text)).toBe(quoted(text).length - 2);
  });

  it('stays quick with nothing but backslashes', () => {
    const before = performance.now();
    expect(quotedLength(`${'\\'.repeat(200_000)}x`)).toBe(200_001);
    expect(performance.now() - before).toBeLessThan(1_000);
  });

  it('finds what does not fit into 32,767 characters with the end mark', () => {
    const line = (args: string[]) => ['agent.exe', ...args].map(quoted).join(' ').length;
    const fits = ['exec', 'x'.repeat(32_766 - line(['exec', '']))];
    expect(line(fits)).toBe(32_766);
    expect(commandLineSurplus('agent.exe', fits, 'win32')).toBe(0);
    expect(commandLineSurplus('agent.exe', [...fits, 'y'], 'win32')).toBe(4);
    expect(commandLineSurplus('agent.exe', ['exec', '"'.repeat(20_000)], 'win32')).toBeGreaterThan(7_000);
    // Other systems allow far more.
    expect(commandLineSurplus('agent', ['x'.repeat(60_000)], 'linux')).toBe(0);
  });

  it('knows that a refused command line started nothing', () => {
    expect(rejectedBeforeLaunch(Object.assign(new Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG', syscall: 'spawn' }))).toBe(true);
    expect(rejectedBeforeLaunch(new Error('Cannot create process, error code: 206'))).toBe(false);
  });
});
