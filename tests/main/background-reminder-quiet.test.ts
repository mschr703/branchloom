import { expect, it, vi } from 'vitest';
import { WindowsQuietMode } from '../../src/main/background-reminder-quiet';

function reader(answers: Array<{ code: number; output: string } | Promise<never>>) {
  let now = 0;
  const run = vi.fn(async () => answers.shift() ?? { code: 1, output: '' });
  const quiet = new WindowsQuietMode({ systemRoot: 'C:\\Windows', run, now: () => now });
  /** What the settings see when they ask, and again after Windows has answered. */
  const ask = async () => { const first = quiet.current(); await new Promise(resolve => setImmediate(resolve)); return [first, quiet.current()]; };
  return { run, ask, quiet, pass: (ms: number) => { now += ms; } };
}

it('asks Windows without waiting for the answer and only reads the state', async () => {
  const { run, ask } = reader([{ code: 0, output: 'PriorityOnly\r\n' }]);
  expect(await ask()).toEqual([null, true]);
  expect(run).toHaveBeenCalledOnce();
  const [file, args] = run.mock.calls[0] as unknown as [string, string[]];
  expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
  expect(args[3]).toContain('NotificationMode');
  expect(args[3]).not.toMatch(/Set-|New-|Remove-|=(?!WindowsRuntime)/);
});

it.each([
  ['Unrestricted', false], ['PriorityOnly', true], ['AlarmsOnly', true],
  // Windows 10 has no such state. PowerShell then prints an empty line.
  ['', null], ['1', null], ['Something else', null],
] as const)('reads %o as %o', async (output, expected) => {
  expect((await reader([{ code: 0, output: `${output}\r\n` }]).ask())[1]).toBe(expected);
});

it('does not trust output of a failed call', async () => {
  expect((await reader([{ code: 1, output: 'PriorityOnly' }]).ask())[1]).toBeNull();
  expect((await reader([Promise.reject(new Error('blocked'))]).ask())[1]).toBeNull();
});

it('waits on request, shares one reading and uses a recent answer', async () => {
  const { run, quiet, pass } = reader([{ code: 0, output: 'PriorityOnly' }, { code: 0, output: 'Unrestricted' }, Promise.reject(new Error('blocked'))]);
  expect(quiet.current()).toBeNull();
  expect(await Promise.all([quiet.ask(), quiet.ask()])).toEqual([true, true]);
  expect(await quiet.ask()).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  pass(20_000);
  expect(await quiet.ask()).toBe(false);
  expect(quiet.current()).toBe(false);
  expect(run).toHaveBeenCalledTimes(2);
  // An old answer is no answer.
  pass(20_000);
  expect(await quiet.ask()).toBeNull();
});

it('looks again after a while, forgets an old answer and rarely repeats a question Windows cannot answer', async () => {
  const known = reader([{ code: 0, output: 'PriorityOnly' }, { code: 0, output: 'Unrestricted' }, { code: 0, output: 'PriorityOnly' }]);
  await known.ask();
  known.pass(5_000); expect(await known.ask()).toEqual([true, true]);
  expect(known.run).toHaveBeenCalledTimes(1);
  known.pass(20_000); expect(await known.ask()).toEqual([true, false]);
  known.pass(5 * 60_000); expect(await known.ask()).toEqual([null, true]);
  const unknown = reader([{ code: 0, output: '' }]);
  await unknown.ask();
  unknown.pass(60_000); await unknown.ask();
  expect(unknown.run).toHaveBeenCalledTimes(1);
  unknown.pass(20 * 60_000); await unknown.ask();
  expect(unknown.run).toHaveBeenCalledTimes(2);
});
