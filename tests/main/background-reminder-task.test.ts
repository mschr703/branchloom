import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WindowsReminderTask, reminderTaskXml } from '../../src/main/background-reminder-task';

const program = { command: 'C:\\Users\\Ada & Co\\Programs\\Branchloom.exe', args: ['--branchloom-check-reminders'] };
const at = [new Date('2026-12-22T09:45:00.250Z')];

function windows(answers: Record<string, number> = {}) {
  const calls: Array<{ file: string; args: string[]; xml?: string }> = [];
  const task = new WindowsReminderTask({ ...program, name: 'Branchloom Reminders - ada', systemRoot: 'C:\\Windows',
    run: async (file, args) => {
      const create = args.indexOf('/XML');
      calls.push({ file, args, ...(args[0] === '/Create' ? { xml: readFileSync(args[create + 1]!).toString('utf16le') } : {}) });
      return { code: answers[args[0]!] ?? 0, output: args[0] === '/user' ? '"desk\\ada","S-1-5-21-1-2-3-1001"\r\n' : '' };
    } });
  return { calls, task, verbs: () => calls.map((call) => call.args[0]) };
}

describe('Windows task for reminders', () => {
  it('describes a check for this person without extra rights, also on battery and after sleep', () => {
    const xml = reminderTaskXml({ ...program, sid: 'S-1-5-21-1-2-3-1001', times: at });
    expect(xml).toContain('<Command>C:\\Users\\Ada &amp; Co\\Programs\\Branchloom.exe</Command>');
    expect(xml).toContain('<Arguments>--branchloom-check-reminders</Arguments>');
    expect(xml).toContain('<UserId>S-1-5-21-1-2-3-1001</UserId>');
    expect(xml).toContain('<LogonType>InteractiveToken</LogonType>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<Interval>PT15M</Interval>');
    // Task Scheduler works in whole seconds. Rounding down would look before the reminder is due.
    expect(xml).toContain('<StartBoundary>2026-12-22T09:45:01Z</StartBoundary>');
    for (const setting of ['<DisallowStartIfOnBatteries>false', '<StopIfGoingOnBatteries>false', '<StartWhenAvailable>true',
      '<WakeToRun>false', '<MultipleInstancesPolicy>Queue', '<ExecutionTimeLimit>PT5M']) expect(xml).toContain(setting);
  });

  it('quotes arguments that contain spaces', () => {
    expect(reminderTaskXml({ command: 'C:\\electron.exe', args: ['C:\\My App', '--flag'], sid: null, times: [] }))
      .toContain('<Arguments>"C:\\My App" --flag</Arguments>');
    expect(() => reminderTaskXml({ command: 'C:\\electron.exe', args: ['a"b'], sid: null, times: [] })).toThrow();
  });

  it('registers once per plan through the Windows program in the system folder', async () => {
    const { calls, task } = windows();
    const token = await task.apply(at, null);
    expect(calls.map((call) => call.file)).toEqual(['C:\\Windows\\System32\\whoami.exe', 'C:\\Windows\\System32\\schtasks.exe']);
    expect(calls[1]!.args.slice(0, 3)).toEqual(['/Create', '/TN', 'Branchloom Reminders - ada']);
    expect(calls[1]!.args).toContain('/F');
    expect(calls[1]!.xml!.startsWith('\ufeff<?xml version="1.0" encoding="UTF-16"?>')).toBe(true);
    expect(() => readFileSync(calls[1]!.args[calls[1]!.args.indexOf('/XML') + 1]!)).toThrow();
    expect(await task.apply(at, token)).toBe(token);
    expect(calls).toHaveLength(2);
    expect(await task.apply([], token)).not.toBe(token);
    expect(calls).toHaveLength(3);
  });

  it('moves the regular check behind an update', async () => {
    const { calls, task } = windows();
    await task.apply([], null, new Date('2026-12-22T09:55:00.000Z'));
    expect(calls[1]!.xml).toContain('<StartBoundary>2026-12-22T09:55:00Z</StartBoundary>');
  });

  it('reports a refused registration', async () => {
    await expect(windows({ '/Create': 1 }).task.apply(at, null)).rejects.toThrow('Windows did not accept');
  });

  it('removes an existing task and accepts that there is none', async () => {
    const existing = windows();
    await existing.task.remove();
    expect(existing.verbs()).toEqual(['/Query', '/Delete']);
    const missing = windows({ '/Query': 1 });
    await missing.task.remove();
    expect(missing.verbs()).toEqual(['/Query']);
    await expect(windows({ '/Delete': 1 }).task.remove()).rejects.toThrow('Windows did not remove');
  });

  it('asks Windows to start the check now', async () => {
    const { calls, task } = windows();
    await task.startNow();
    expect(calls[0]!.args).toEqual(['/Run', '/TN', 'Branchloom Reminders - ada']);
  });
});
