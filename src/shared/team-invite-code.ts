/** One copyable value containing the coordinator origin and a one-time 256-bit invitation secret. */
const PREFIX = 'BL1';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const ORIGIN = /^[A-Za-z0-9_-]{1,400}$/;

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
