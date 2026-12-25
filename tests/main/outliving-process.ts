/**
 * A script for Node that starts another program and goes on by itself. Nobody can tell any more that the other one belongs to it, because the
 * process between them is gone. So it outlives the script and holds its output, until the file `over` is there. It writes its folder into `alive`
 * and holds that one only with `stay`.
 */
export function outlivingScript(alive: string, over: string, stay = false): string {
  const stays = `const fs = require('node:fs'), end = Date.now() + 40000; fs.writeFileSync(${JSON.stringify(alive)}, process.cwd()); setInterval(() => { if (fs.existsSync(${JSON.stringify(over)}) || Date.now() > end) process.exit(0); }, 100);`;
  const between = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(stays)}], { cwd: ${stay ? 'process.cwd()' : "require('node:os').tmpdir()"}, stdio: 'inherit', detached: true, windowsHide: true }).unref();`;
  return `require('node:child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(between)}], { stdio: 'inherit', windowsHide: true });\nsetInterval(() => undefined, 1000);\n`;
}

/** What came first: the end of the work, or ten seconds. */
export const withinSeconds = <T>(work: Promise<T>): Promise<T | 'still waiting'> => Promise.race([work, new Promise<'still waiting'>(resolve => { setTimeout(resolve, 10_000, 'still waiting'); })]);
