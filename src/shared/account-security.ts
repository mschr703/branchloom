export interface PersonalSessionRevoke { accountId: string; sessionId: string }
export interface PersonalPasswordChange { accountId: string; currentPassword: string; newPassword: string }

/** Match personal sign-in. Count Unicode characters without changing the submitted password. */
export function validAccountPassword(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || !value.trim() || /[\uD800-\uDFFF]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 15 && length <= 128;
}
