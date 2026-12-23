/** Whose tabs and logins are open. Nothing crosses from one owner to another. */
export type BrowserOwner =
  | { kind: 'none' }
  | { kind: 'project'; projectId: string }
  | { kind: 'team'; workspaceId: string; projectId: string; memberId: string };

export function browserOwnerKey(owner: BrowserOwner): string {
  const parts = owner?.kind === 'none' ? [] : owner?.kind === 'project' ? [owner.projectId]
    : owner?.kind === 'team' ? [owner.workspaceId, owner.projectId, owner.memberId] : null;
  if (!parts || !parts.every(part => typeof part === 'string' && part.length > 0 && part.length <= 200)) throw new Error('Für diese Webvorschau fehlt das Projekt.');
  return [owner.kind, ...parts.map(encodeURIComponent)].join(':');
}

export type TeamBrowserOwner = Extract<BrowserOwner, { kind: 'team' }>;
/** Names the page of a shared card on this device. A local card can carry the same ID, and another member another right. */
export function teamCardKey(owner: Omit<TeamBrowserOwner, 'kind'>, cardId: string): string {
  if (typeof cardId !== 'string' || !cardId || cardId.length > 200) throw new Error('Diese Karte gibt es nicht.');
  return `${browserOwnerKey({ ...owner, kind: 'team' })}:${encodeURIComponent(cardId)}`;
}
/** Null for a local card. */
export function teamCardOf(key: string): { owner: TeamBrowserOwner; cardId: string } | null {
  const end = typeof key === 'string' ? key.lastIndexOf(':') : -1, owner = end > 0 ? browserOwnerOf(key.slice(0, end)) : null;
  return owner?.kind === 'team' && end < key.length - 1 ? { owner, cardId: decodeURIComponent(key.slice(end + 1)) } : null;
}
/** Reads back what `browserOwnerKey` wrote. */
export function browserOwnerOf(key: string): BrowserOwner | null {
  const [kind, ...parts] = key.split(':'), [first, projectId, memberId] = parts.map(decodeURIComponent);
  return kind === 'none' && !parts.length ? { kind } : kind === 'project' && parts.length === 1 && first ? { kind, projectId: first }
    : kind === 'team' && parts.length === 3 && first && projectId && memberId ? { kind, workspaceId: first, projectId, memberId } : null;
}

/** Tabs and logins without a project: opened without one, or before every project had its own. */
export interface EarlierBrowser { tabs: number; logins: boolean; assigned: boolean; assignable: boolean }
export interface BrowserSpaceState { key: string; showsEarlier: boolean; earlier: EarlierBrowser | null }
export type EarlierBrowserInput = { action: 'show' | 'leave' | 'assign' | 'release' } | { action: 'clear'; confirmed?: true };
/** Everything the web preview stored for one project. Nothing of it can be brought back. */
export interface ForgetBrowserInput { owner: BrowserOwner; confirmed: true }
/** `runId` names the running preview of the card, if the address is its own. */
export interface CardPreviewTab { cardId: string; runId: string | null; title: string; url: string; /** Shows the page as it was left, as long as its server is still the same. */ keep?: true }
/** `error` of a card tab whose preview was stopped, or whose port belongs to another run by now. */
export const CARD_PREVIEW_ENDED = 'card-preview-ended';
