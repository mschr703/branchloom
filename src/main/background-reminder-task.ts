import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import type { ReminderSchedule } from './background-reminders';

/** Seven minutes past, so the regular check does not meet reminders for full or half hours. */
const REGULAR_START = new Date('2026-01-01T00:07:00Z');
const TIMEOUT_MS = 15_000;

type Run = (file: string, args: string[]) => Promise<{ code: number; output: string }>;
const run: Run = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 1_000_000 }, (error, stdout) =>
    resolve({ code: error ? 1 : 0, output: String(stdout) }));
});

const xmlText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Whole seconds, rounded up. */
const boundary = (value: Date) => new Date(Math.ceil(value.getTime() / 1000) * 1000).toISOString().replace('.000Z', 'Z');

function argument(value: string): string {
  if (/["\r\n]/.test(value) || value.endsWith('\\')) throw new Error('Unsupported program argument.');
  return /\s/.test(value) ? `"${value}"` : value;
}

/** Runs only in the session of this person, without extra rights, and never wakes the computer. */
export function reminderTaskXml(input: { command: string; args: string[]; sid: string | null; times: Date[];
  regularStart?: Date }): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Checks due Branchloom team reminders without opening a window. Turn it off in Branchloom under Notifications.</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <Repetition>
        <Interval>PT15M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>${boundary(input.regularStart ?? REGULAR_START)}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>${input.times.map((time) => `
    <TimeTrigger>
      <StartBoundary>${boundary(time)}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>`).join('')}
  </Triggers>
  <Principals>
    <Principal id="Author">${input.sid ? `
      <UserId>${xmlText(input.sid)}</UserId>` : ''}
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Queue</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlText(input.command)}</Command>
      <Arguments>${xmlText(input.args.map(argument).join(' '))}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

/** The Windows Task Scheduler starts the check while Branchloom is closed. */
export class WindowsReminderTask implements ReminderSchedule {
  private sid: string | null | undefined;

  constructor(private readonly options: { command: string; args: string[]; name: string; systemRoot: string; run?: Run }) {}

  private system(program: string, args: string[]) {
    return (this.options.run ?? run)(win32.join(this.options.systemRoot, 'System32', program), args);
  }

  /** Without the account ID, Windows uses the account that registers the task. */
  private async account(): Promise<string | null> {
    if (this.sid === undefined) {
      const { code, output } = await this.system('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
      this.sid = code === 0 ? /"(S-1-[0-9-]+)"/.exec(output)?.[1] ?? null : null;
    }
    return this.sid;
  }

  async apply(times: Date[], current: string | null, notBefore?: Date): Promise<string> {
    const { command, args, name } = this.options;
    const plan = { command, args, times, ...(notBefore ? { regularStart: notBefore } : {}) };
    const mark = createHash('sha256').update(reminderTaskXml({ ...plan, sid: null })).digest('hex');
    if (mark === current) return mark;
    const file = join(tmpdir(), `branchloom-reminders-${randomUUID()}.xml`);
    try {
      await writeFile(file, Buffer.from(`\ufeff${reminderTaskXml({ ...plan, sid: await this.account() })}`, 'utf16le'),
        { mode: 0o600, flag: 'wx' });
      const { code } = await this.system('schtasks.exe', ['/Create', '/TN', name, '/XML', file, '/F']);
      if (code !== 0) throw new Error('Windows did not accept the reminder check.');
    } finally { await rm(file, { force: true }); }
    return mark;
  }

  async remove(): Promise<void> {
    const { name } = this.options;
    if ((await this.system('schtasks.exe', ['/Query', '/TN', name])).code !== 0) return;
    if ((await this.system('schtasks.exe', ['/Delete', '/TN', name, '/F'])).code !== 0)
      throw new Error('Windows did not remove the reminder check.');
  }

  async startNow(): Promise<void> {
    await this.system('schtasks.exe', ['/Run', '/TN', this.options.name]);
  }
}
