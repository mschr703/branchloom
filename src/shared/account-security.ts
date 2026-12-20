export interface PersonalSessionRevoke { accountId: string; sessionId: string }
export interface PersonalPasswordChange { accountId: string; currentPassword: string; newPassword: string; totp?: string }

export type PersonalMfaAction =
  | { action: 'status'; accountId: string }
  | { action: 'setup'; accountId: string; currentPassword: string }
  | { action: 'confirm' | 'disable'; accountId: string; currentPassword: string; totp: string }
  | { action: 'reset'; username: string; password: string; backupCode: string };
export type PersonalMfaResult =
  | { action: 'status'; enabled: boolean; setupAvailable: boolean }
  | { action: 'setup'; secret: string; expiresAt: string }
  | { action: 'confirm'; backupCode: string }
  | { action: 'disable' | 'reset' };

export const validTotp = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9]{6}$/.test(value);
export const validBackupCode = (value: unknown): value is string =>
  typeof value === 'string' && /^BLM1\.[a-zA-Z0-9_-]{43}$/.test(value);

/** Match personal sign-in. Count Unicode characters without changing the submitted password. */
export function validAccountPassword(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || !value.trim() || /[\uD800-\uDFFF]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 15 && length <= 128;
}
