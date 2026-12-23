import { FIXABLE_KINDS, type AgentKind } from './team-card-agent';

/** The providers a device may report. An own program has a private name, so it is never reported as set up. */
export type ProviderKind = typeof FIXABLE_KINDS[number];

/** The rest of one usage window. `minutes` is its length, for example 300 or 10080. */
export interface UsageWindow { leftPercent: number; minutes: number | null; resetsAt: string }
/** What the provider last measured. Work after that time is not in it. */
export interface ProviderUsage { measuredAt: string; windows: UsageWindow[] }

/** What the team learns about one provider of a member. Never an account, a mail address, a plan or the name of a profile. */
export interface MemberProvider {
  kind: AgentKind;
  /** When a device of this member last found an enabled profile with its program. Null: no device says so. */
  setUpAt: string | null;
  /** The start of the newest run on a card of this project. Work elsewhere stays private. */
  usedAt: string | null;
  /** Only while a device of this member shares it. */
  usage?: ProviderUsage;
}

export interface ProviderScope { workspaceId: string; projectId: string; expectedMemberId: string }
/** Applies to all devices of the member. The team server keeps it. */
export interface ProviderSharing { shown: boolean }
export interface ProviderReport { deviceId: string; kinds: ProviderKind[]; usage?: ProviderUsage & { kind: ProviderKind } }
/** The consent on this device. `now` is what the team would see. */
export interface UsageSharing { on: boolean; now: ProviderUsage | null }

export const PROVIDER_BYTES = 1024;
export const PROVIDERS_UNSUPPORTED = 'This team server cannot show providers yet.';
const INVALID = 'Invalid provider report.';
const DEVICE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KINDS: readonly unknown[] = [...FIXABLE_KINDS, 'custom'];
const MAX_LISTED = 20;
const MAX_WINDOWS = 4;
const MAX_WINDOW = 32 * 24 * 60;

const only = (value: Record<string, unknown>, keys: string) => Object.keys(value).sort().join() === keys;
const object = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
/** Exactly the form that this app writes. A looser date could carry a comment to the team. */
const instant = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function checkedUsage(value: Record<string, unknown>): ProviderUsage {
  const { measuredAt, windows } = value;
  if (!instant(measuredAt) || !Array.isArray(windows) || !windows.length || windows.length > MAX_WINDOWS) throw Error(INVALID);
  return { measuredAt, windows: windows.map(raw => {
    const item = object(raw);
    const { leftPercent, minutes, resetsAt } = item;
    const whole = (number: unknown, least: number, most: number) => Number.isInteger(number) && Number(number) >= least && Number(number) <= most;
    if (!only(item, 'leftPercent,minutes,resetsAt') || !whole(leftPercent, 0, 100) || (minutes !== null && !whole(minutes, 1, MAX_WINDOW)) ||
      !instant(resetsAt) || Date.parse(resetsAt) - Date.parse(measuredAt) > MAX_WINDOW * 60_000) throw Error(INVALID);
    return { leftPercent: leftPercent as number, minutes: minutes as number | null, resetsAt };
  }) };
}

/** Exactly these fields, so a report can never carry an account, a model or a path. */
export function checkedProviderChange(value: Record<string, unknown>): ProviderReport | ProviderSharing {
  if (only(value, 'shown') && typeof value.shown === 'boolean') return { shown: value.shown };
  const { deviceId, kinds } = value;
  const usage = Object.hasOwn(value, 'usage') ? object(value.usage) : null;
  if (!only(value, usage ? 'deviceId,kinds,usage' : 'deviceId,kinds') || typeof deviceId !== 'string' || !DEVICE.test(deviceId) || !Array.isArray(kinds) ||
    new Set(kinds).size !== kinds.length || kinds.some(kind => !(FIXABLE_KINDS as readonly unknown[]).includes(kind))) throw Error(INVALID);
  if (usage && (!only(usage, 'kind,measuredAt,windows') || !kinds.includes(usage.kind))) throw Error(INVALID);
  return { deviceId: deviceId.toLowerCase(), kinds: kinds as ProviderKind[], ...(usage && { usage: { kind: usage.kind as ProviderKind, ...checkedUsage(usage) } }) };
}

const time = (value: unknown): value is string | null => value === null || instant(value);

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
    return KINDS.includes(item.kind) ? [{ kind: item.kind as AgentKind, setUpAt: item.setUpAt, usedAt: item.usedAt,
      ...(item.usage !== undefined && { usage: checkedUsage(object(item.usage)) }) }] : [];
  });
}
