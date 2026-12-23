import { FIXABLE_KINDS, type AgentKind } from './team-card-agent';

/** The providers a device may report. An own program has a private name, so it is never reported as set up. */
export type ProviderKind = typeof FIXABLE_KINDS[number];

/** What the team learns about one provider of a member. Never an account, a mail address, a plan or the name of a profile. */
export interface MemberProvider {
  kind: AgentKind;
  /** When a device of this member last found an enabled profile with its program. Null: no device says so. */
  setUpAt: string | null;
  /** The start of the newest run on a card of this project. Work elsewhere stays private. */
  usedAt: string | null;
}

export interface ProviderScope { workspaceId: string; projectId: string; expectedMemberId: string }
/** Applies to all devices of the member. The team server keeps it. */
export interface ProviderSharing { shown: boolean }
export interface ProviderReport { deviceId: string; kinds: ProviderKind[] }

export const PROVIDER_BYTES = 1024;
export const PROVIDERS_UNSUPPORTED = 'This team server cannot show providers yet.';
const INVALID = 'Invalid provider report.';
const DEVICE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KINDS: readonly unknown[] = [...FIXABLE_KINDS, 'custom'];
const MAX_LISTED = 20;

const only = (value: Record<string, unknown>, keys: string) => Object.keys(value).sort().join() === keys;

/** Exactly these fields, so a report can never carry an account, a model or a path. */
export function checkedProviderChange(value: Record<string, unknown>): ProviderReport | ProviderSharing {
  if (only(value, 'shown') && typeof value.shown === 'boolean') return { shown: value.shown };
  const { deviceId, kinds } = value;
  if (!only(value, 'deviceId,kinds') || typeof deviceId !== 'string' || !DEVICE.test(deviceId) || !Array.isArray(kinds) ||
    new Set(kinds).size !== kinds.length || kinds.some(kind => !(FIXABLE_KINDS as readonly unknown[]).includes(kind))) throw Error(INVALID);
  return { deviceId: deviceId.toLowerCase(), kinds: kinds as ProviderKind[] };
}

const time = (value: unknown): value is string | null =>
  value === null || typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

/** Undefined for a server without this feature. A program that this app does not know yet is left out. */
export function checkedMemberProviders(value: unknown): MemberProvider[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_LISTED) throw Error(INVALID);
  const seen = new Set<unknown>();
  return value.flatMap(raw => {
    const item = raw as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || typeof item.kind !== 'string' || seen.has(item.kind) || !time(item.setUpAt) || !time(item.usedAt))
      throw Error(INVALID);
    seen.add(item.kind);
    return KINDS.includes(item.kind) ? [{ kind: item.kind as AgentKind, setUpAt: item.setUpAt, usedAt: item.usedAt }] : [];
  });
}
