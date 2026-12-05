import { describe, expect, it } from 'vitest';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { CodexPipeProcess } from '../../src/main/codex-pipe-process';

describe('one-shot Codex pipe transport', () => {
  it('keeps long JSONL records intact and stderr separate from the readable event parser', async () => {
    const message = 'Observed sample '.repeat(400);
    const script = `process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(message)}}})+'\\n');
      process.stderr.write('synthetic stderr diagnostic\\n');`;
    const processHandle = new CodexPipeProcess(process.execPath, ['-e', script], { cwd: process.cwd(), env: process.env });
    const stdout: string[] = [];
    const stderr: string[] = [];
    processHandle.onData((data) => stdout.push(data));
    processHandle.onDiagnostic((data) => stderr.push(data));
    const exitCode = await new Promise<number>((resolve) => processHandle.onExit((event) => resolve(event.exitCode)));
    expect(exitCode).toBe(0);
    expect(stderr.join('')).toBe('synthetic stderr diagnostic\n');
    const decoded = new CodexJsonlOutput();
    const rendered = stdout.map((data) => decoded.feed(data).display).join('') + decoded.flush().display;
    expect(rendered).toBe(`${message}\r\n`);
    expect(rendered).not.toContain('unlesbares JSONL');
    expect(stdout.join('')).toContain('"type":"item.completed"');
    expect(() => processHandle.write('late instruction')).toThrow('one-shot Codex run cannot accept terminal input');
  });

  it('stops its own child process', async () => {
    const processHandle = new CodexPipeProcess(process.execPath,
      ['-e', "process.stdout.write('ready\\n'); setInterval(() => {}, 1000);"],
      { cwd: process.cwd(), env: process.env });
    await new Promise<void>((resolve) => processHandle.onData((data) => { if (data.includes('ready')) resolve(); }));
    processHandle.kill();
    const exitCode = await Promise.race([
      new Promise<number>((resolve) => processHandle.onExit((event) => resolve(event.exitCode))),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Codex pipe child did not stop')), 8_000)),
    ]);
    expect(exitCode).not.toBe(0);
  });

  it('decodes a Unicode character split across stdout chunks', async () => {
    const script = `const event=Buffer.from(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Grün ✓'}})+'\\n');
      const marker=event.indexOf(Buffer.from('✓')); process.stdout.write(event.subarray(0,marker+1));
      setTimeout(()=>process.stdout.write(event.subarray(marker+1)),10);`;
    const processHandle = new CodexPipeProcess(process.execPath, ['-e', script], { cwd: process.cwd(), env: process.env });
    const chunks: string[] = [];
    processHandle.onData((data) => chunks.push(data));
    const exitCode = await new Promise<number>((resolve) => processHandle.onExit((event) => resolve(event.exitCode)));
    expect(exitCode).toBe(0);
    const decoder = new CodexJsonlOutput();
    expect(chunks.map((part) => decoder.feed(part).display).join('') + decoder.flush().display).toBe('Grün ✓\r\n');
  });
});
