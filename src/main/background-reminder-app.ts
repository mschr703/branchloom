import { app, Notification, powerMonitor, safeStorage } from 'electron';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { userInfo } from 'node:os';
import { ReminderDesktop, REMINDER_CHECK, claimProfile, isReminderCheck, runReminderCheck } from './background-reminder-desktop';
import { reminderReader } from './background-reminder-source';
import { WindowsQuietMode } from './background-reminder-quiet';
import { WindowsReminderTask } from './background-reminder-task';
import { BackgroundReminders, type ReminderToast } from './background-reminders';
import { TeamConnectionStore } from './team-connection-store';
import { TeamJoinAttemptStore } from './team-join-attempt';
import { TeamRemoteClient } from './team-remote-client';
import { TeamSecretStorage } from './team-secret-storage';
import type { TeamReminderTarget } from '../shared/background-reminders';

// The installer gives the start menu entry the same ID and removes the class after uninstalling.
const INSTALLED = { id: 'de.mschr.branchloom', activator: '{4285B09E-AE4D-4DDF-8903-86B17938E130}' };
// A source run must not take over the entry of the installed app.
const SOURCE = { id: 'de.mschr.branchloom.reminder-test', activator: '{A7F5EB48-8190-43E9-AC13-8A177CE42FCF}' };
const SOURCE_PROFILE = '--branchloom-reminder-profile=';
const SHOW_MS = 5_000;

/** Source runs only: Windows Task Scheduler cannot pass BRANCHLOOM_DEV_USER_DATA to a check. */
export function reminderTestProfile(): string | undefined {
  if (app.isPackaged || !isReminderCheck(process.argv)) return undefined;
  const profile = process.argv.find((value) => value.startsWith(SOURCE_PROFILE))?.slice(SOURCE_PROFILE.length);
  return profile && isAbsolute(profile) ? profile : undefined;
}

/** Tests of this feature share one source profile between a desktop and its checks, like the installed app does. */
export const reminderTest = (): boolean => !app.isPackaged &&
  (process.env.BRANCHLOOM_DEV_REMINDERS === '1' && Boolean(process.env.BRANCHLOOM_DEV_USER_DATA) || reminderTestProfile() !== undefined);

const marker = () => join(app.getPath('userData'), 'background-reminder-check.pid');
export function claimReminderProfile(): boolean {
  const check = isReminderCheck(process.argv);
  // Nothing is drawn, so a regular check does not need to wake the graphics driver.
  if (check) app.disableHardwareAcceleration();
  return claimProfile(() => app.requestSingleInstanceLock(), marker(), check);
}

/** Only the installed Windows app has a lasting place that Windows can start and name in a notification. */
function schedule(ownProfile: boolean): WindowsReminderTask | null {
  const installed = ownProfile && process.platform === 'win32' && app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'));
  if (!installed && !reminderTest()) return null;
  return new WindowsReminderTask({ command: process.execPath, systemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    // The installer removes the task under this name. Task names are shared by everyone on this computer.
    name: `${installed ? 'Branchloom Reminders' : 'Branchloom Reminder Test'} - ${process.env.USERNAME ?? userInfo().username}`,
    args: installed ? [REMINDER_CHECK] : [app.getAppPath(), REMINDER_CHECK, SOURCE_PROFILE + app.getPath('userData')] });
}

const shown = new Set<Notification>();
function deliver(toast: ReminderToast): Promise<'shown' | 'failed' | 'unknown'> {
  if (!Notification.isSupported()) return Promise.resolve('failed');
  return new Promise((resolve) => {
    const notification = new Notification(toast);
    // Keep it alive. A collected notification can lose its events.
    shown.add(notification);
    const limit = setTimeout(() => resolve('unknown'), SHOW_MS);
    const end = (result: 'shown' | 'failed') => { clearTimeout(limit); resolve(result); };
    notification.once('show', () => end('shown'));
    notification.once('failed', () => { shown.delete(notification); end('failed'); });
    notification.once('close', () => shown.delete(notification));
    notification.show();
  });
}

function create(connections: TeamConnectionStore, remote: TeamRemoteClient, database: () => Database.Database | null,
  ownProfile = true) {
  const task = schedule(ownProfile);
  if (task && process.platform === 'win32') {
    const identity = app.isPackaged ? INSTALLED : SOURCE;
    if (!app.isPackaged) app.setName('Branchloom Reminder Test');
    app.setAppUserModelId(identity.id);
    app.setToastActivatorCLSID(identity.activator);
  }
  const quiet = process.platform === 'win32' ? new WindowsQuietMode({ systemRoot: process.env.SystemRoot ?? 'C:\\Windows' }) : null;
  const reminders = new BackgroundReminders({
    file: join(app.getPath('userData'), 'background-reminders.json'), schedule: task, deliver,
    accounts: () => connections.list(), read: reminderReader(connections, remote, database),
    // 'unknown' counts as locked. A title must never reach a lock screen by mistake.
    locked: () => !['active', 'idle'].includes(powerMonitor.getSystemIdleState(60)),
    // Somebody used this device within the last minute, and Do Not Disturb did not keep the notification off the screen.
    seen: async () => powerMonitor.getSystemIdleState(60) === 'active' && await quiet?.ask() === false,
  });
  return { reminders, task, quiet };
}

/** `ownProfile` is false for smoke tests, test profiles and separate team builds. They must not touch the task of the installed app. */
export function createReminderDesktop(connections: TeamConnectionStore, remote: TeamRemoteClient, database: Database.Database,
  ownProfile: boolean, show: (target: TeamReminderTarget) => boolean): ReminderDesktop {
  const { reminders, task, quiet } = create(connections, remote, () => database, ownProfile);
  const desktop = new ReminderDesktop(reminders, async () => { await task?.startNow(); }, show, () => {
    // Also receives the click that started Branchloom, and clicks on notifications from an earlier check.
    if (process.platform === 'win32') Notification.handleActivation((details) => {
      void desktop.activated(details.arguments).catch(() => undefined);
    });
  }, () => quiet?.current() ?? null);
  if (task) desktop.start();
  return desktop;
}

/** Runs without a window and without opening the project store, then ends the process. */
export async function checkRemindersWithoutWindow(): Promise<void> {
  const directory = app.getPath('userData');
  const connections = new TeamConnectionStore(directory, new TeamSecretStorage(directory, safeStorage, 'team-connections'));
  const remote = new TeamRemoteClient(connections,
    new TeamJoinAttemptStore(directory, new TeamSecretStorage(directory, safeStorage, 'team-join-attempt')));
  let database: Database.Database | null = null;
  try {
    const { reminders } = create(connections, remote, () => {
      const file = join(directory, 'studio.sqlite');
      if (!database && existsSync(file)) database = new Database(file, { readonly: true, fileMustExist: true });
      return database;
    });
    await runReminderCheck(reminders, marker(), (opened) => app.on('second-instance', (_event, argv) => {
      if (!isReminderCheck(argv)) opened();
    }));
  } finally { (database as Database.Database | null)?.close(); app.exit(0); }
}
