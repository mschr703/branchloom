import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GoogleCalendarAuth, isGoogleClientId } from './google-calendar-auth';
import { GoogleCalendar } from './google-calendar';
import { GoogleCalendarStore } from './google-calendar-store';
import { TeamSecretStorage } from './team-secret-storage';
import type { TeamConnectionStore } from './team-connection-store';
import type { TeamRemoteClient } from './team-remote-client';

/** A packaged desktop trusts only its build metadata. No renderer input chooses the OAuth app. */
export function calendarClientId(app: { isPackaged: boolean; getAppPath(): string },
  developmentId = process.env.BRANCHLOOM_GOOGLE_CALENDAR_CLIENT_ID): string {
  if (!app.isPackaged) return isGoogleClientId(developmentId) ? developmentId : '';
  try {
    const path = join(app.getAppPath(), 'package.json');
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 256 * 1024) return '';
    const value: unknown = JSON.parse(readFileSync(path, 'utf8')).branchloomGoogleCalendarClientId;
    return isGoogleClientId(value) ? value : '';
  } catch { return ''; }
}

export function desktopCalendar(app: Parameters<typeof calendarClientId>[0], directory: string,
  secure: ConstructorParameters<typeof TeamSecretStorage>[1], connections: TeamConnectionStore, remote: TeamRemoteClient,
  openBrowser: (url: string) => Promise<void>) {
  const id = calendarClientId(app);
  const auth = new GoogleCalendarAuth(id, openBrowser);
  const store = new GoogleCalendarStore(directory, new TeamSecretStorage(directory, secure, 'google-calendar'));
  return new GoogleCalendar(id, auth, remote, async scope => {
    const saved = (await connections.list()).find(item =>
      item.workspaceId === scope.workspaceId && item.memberId === scope.expectedMemberId);
    return saved?.coordinatorUrl;
  }, store);
}
