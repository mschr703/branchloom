/** Only self-hosted invitations carry a coordinator address. */
const PREFIX = 'BL1';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const ORIGIN = /^[A-Za-z0-9_-]{1,400}$/;

const SHORT_GROUP = '[0-9A-HJKMNP-TV-Z]{4}';
export const cloudShortCodePattern = new RegExp(`^${SHORT_GROUP}(?:-${SHORT_GROUP}){3}$`);
const legacyCloudCode = /^BLC1\.[A-Za-z0-9_-]{43}$/;
export const cloudInvitePattern = new RegExp(`${legacyCloudCode.source}|${cloudShortCodePattern.source}`);

/** Normalize user input only. Issued codes must already be canonical. */
export function normalizeCloudInviteCode(value: string): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  const raw = value.trim();
  if (legacyCloudCode.test(raw)) return raw;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 \t-]*[a-zA-Z0-9]$/.test(raw)) return null;
  const compact = raw.replace(/[ \t-]/g, '').toUpperCase();
  if (compact.length !== 16) return null;
  const code = compact.match(/.{4}/g)!.join('-');
  return cloudShortCodePattern.test(code) ? code : null;
}

export function makeTeamInviteCode(coordinatorUrl: string, inviteSecret: string): string {
  if (!SECRET.test(inviteSecret) || !coordinatorUrl || coordinatorUrl.length > 300 ||
    !/^[\x21-\x7e]+$/.test(coordinatorUrl)) throw new Error('Team invitation is invalid.');
  if (coordinatorUrl.startsWith('https://') && coordinatorUrl.endsWith('/cloud')) return 'BLC1.' + inviteSecret;
  const encoded = btoa(coordinatorUrl).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${PREFIX}.${encoded}.${inviteSecret}`;
}

export function readTeamInviteCode(value: string): { coordinatorUrl: string; inviteSecret: string } {
  const code = typeof value === 'string' ? value.trim() : '';
  if (code.length > 500) throw new Error('Team invitation code is invalid.');
  const parts = code.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX || !ORIGIN.test(parts[1]!) || !SECRET.test(parts[2]!))
    throw new Error('Team invitation code is invalid.');
  try {
    const encoded = parts[1]!;
    const origin = atob(encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4));
    if (!origin || origin.length > 300 || !/^[\x21-\x7e]+$/.test(origin) ||
      btoa(origin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== encoded)
      throw new Error('Invalid origin.');
    return { coordinatorUrl: origin, inviteSecret: parts[2]! };
  } catch { throw new Error('Team invitation code is invalid.'); }
}
