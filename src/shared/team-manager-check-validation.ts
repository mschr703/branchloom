import { validPoint } from './team-join-point';
import type { TeamManagerCheck, TeamManagerProof } from './team-manager-coordination';

export const MAX_MANAGER_FIELDS = 64;
export const validManagerId = (id: unknown): id is string => typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}

/** Match Git's slash-separated relative paths. No drive names, alternate streams, dotfiles or Windows device aliases. */
export function validManagerFile(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 300 || !/\.json$/i.test(value)) return false;
  return value.split('/').every((part) => part.length <= 255 && /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_. -]*$/u.test(part)
    && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part)
    && !/^(?:users|home|appdata|node_modules|profiles?)$/i.test(part)
    && !/^(?:private|env|auth|oauth|package|package-lock|npm-shrinkwrap|composer|manifest|firebase|vercel|global)(?:[. -]|$)/i.test(part)
    && !/(?:config|settings|credentials?|secrets?|passw(?:ord|ort|d)|tokens?|api[._ -]?key|private[._ -]?key|service[._ -]?account)/i.test(part)
    && !/(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i.test(part)
    && !/(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{20,})/.test(part));
}

export function validManagerCheck(value: unknown, cardIds: string[]): value is TeamManagerCheck {
  const point = (value as TeamManagerCheck | null)?.kind === 'join-point';
  if (!exact(value, ['kind', 'mappingCardId', 'mappingFile', 'recordsCardId', 'recordsFile', ...(point ? ['point'] : [])])
    || (point ? !validPoint(value.point) : value.kind !== 'json-fields')
    || !Array.isArray(cardIds) || !validManagerId(value.mappingCardId) || !validManagerId(value.recordsCardId)
    || !cardIds.includes(value.mappingCardId) || !cardIds.includes(value.recordsCardId)
    || value.mappingCardId.toLowerCase() === value.recordsCardId.toLowerCase()
    || !validManagerFile(value.mappingFile) || !validManagerFile(value.recordsFile)) return false;
  return value.mappingFile.normalize('NFC').toLowerCase() !== value.recordsFile.normalize('NFC').toLowerCase();
}

/** A proof carries no paths, field names, record values or exception text. */
export function validManagerProof(value: unknown): value is TeamManagerProof {
  if (!exact(value, ['role', 'issue', 'keys', 'digest']) || (value.role !== 'mapping' && value.role !== 'records')
    || !Array.isArray(value.keys) || value.keys.length > MAX_MANAGER_FIELDS) return false;
  if (value.issue !== null) return (value.issue === 'missing' || value.issue === 'invalid' || value.issue === 'unsafe')
    && !value.keys.length && value.digest === null;
  return digest(value.digest) && value.keys.length > 0 && Array.from(value.keys).every(digest)
    && new Set(value.keys).size === value.keys.length;
}
