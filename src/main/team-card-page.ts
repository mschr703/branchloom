import type Database from 'better-sqlite3';
import { browserOwnerKey, teamCardOf, type BrowserOwner, type TeamBrowserOwner } from '../shared/browser-space';
import type { CardPageState, OpenCardPageInput, StartPageInput } from '../shared/card-page';
import { teamAccessDenied } from '../shared/team-access';
import type { StudioBrowser } from './browser';
import { isLocalDevUrl, isSafeBrowserUrl, normalizeBrowserAddress } from './browser-policy';
import type { CardPreviewPorts } from './browser-sessions';
import { pageAddress, type CardPages } from './card-page';

/** Cards leave a shared project without a word to this device. Older addresses make room. */
const KEPT = 200;
type Access = { member: { id: string; revokedAt?: string | null }; projects: { id: string }[] };

/** The page next to a shared card. Address and start page stay on this device and belong to one member. */
export class TeamCardPages {
  private readonly titles = new Map<string, string>();
  /** What the team server said last. Without a word from it, for example offline, the saved membership counts. */
  private readonly access = new Map<string, { memberId: string | null; projects: Set<string> }>();

  constructor(private readonly db: Database.Database, private readonly ports: Pick<CardPreviewPorts, 'cardOn'>, private readonly browser: () => Pick<StudioBrowser, 'openCard' | 'endCards'> | null,
    /** Who this device is in that team right now, as far as it is saved here. */ private readonly member: (workspaceId: string) => Promise<string | null>) {
    db.exec(`CREATE TABLE IF NOT EXISTS team_card_pages (owner TEXT NOT NULL, card_id TEXT NOT NULL, address TEXT NOT NULL, PRIMARY KEY (owner, card_id));
      CREATE TABLE IF NOT EXISTS team_start_pages (owner TEXT PRIMARY KEY, address TEXT NOT NULL);`);
  }

  async state(key: string): Promise<CardPageState> { return this.known(await this.allowed(key)); }

  async open({ cardId: key, address, title }: OpenCardPageInput): Promise<CardPageState> {
    const card = await this.allowed(key), state = this.known(card);
    if (title?.trim()) this.titles.set(key, title.trim().slice(0, 300));
    let { url } = state.next;
    if (address !== null) {
      if (address.startsWith('/')) throw new Error('Gib eine ganze Adresse ein, zum Beispiel localhost:5173.');
      url = normalizeBrowserAddress(address);
      if (!this.free(url)) throw new Error('Diese Adresse gehört zur Vorschau einer anderen Karte.');
    }
    if (!url) return state;
    const browser = this.browser();
    if (!browser) throw new Error('Die Webvorschau ist nicht verfügbar.');
    await browser.openCard(card.owner, { cardId: key, title: this.titles.get(key) ?? '', url, runId: null, ...(address === null && { keep: true as const }) });
    return address === null ? state : this.known(card);
  }

  /** Called for every page a shared card really showed. */
  visited(key: string, address: string): void {
    const card = teamCardOf(key);
    if (!card || address.length > 2048 || !isSafeBrowserUrl(address) || !this.free(address)) return;
    const owner = browserOwnerKey(card.owner);
    this.db.prepare('INSERT OR REPLACE INTO team_card_pages (owner, card_id, address) VALUES (?, ?, ?)').run(owner, card.cardId, pageAddress(address));
    this.db.prepare('DELETE FROM team_card_pages WHERE owner = ? AND rowid NOT IN (SELECT rowid FROM team_card_pages WHERE owner = ? ORDER BY rowid DESC LIMIT ?)').run(owner, owner, KEPT);
  }

  /** The addresses its cards showed last. The start page is a choice of the person and stays. */
  forget(owner: TeamBrowserOwner): void { this.db.prepare('DELETE FROM team_card_pages WHERE owner = ?').run(browserOwnerKey(owner)); }

  async setHome(owner: TeamBrowserOwner, address: string | null): Promise<string | null> {
    await this.requireAccess(owner);
    const key = browserOwnerKey(owner);
    if (address === null) { this.db.prepare('DELETE FROM team_start_pages WHERE owner = ?').run(key); return null; }
    const url = normalizeBrowserAddress(address);
    this.db.prepare('INSERT OR REPLACE INTO team_start_pages (owner, address) VALUES (?, ?)').run(key, url);
    return url;
  }

  /** Passes on what the team server says about this member. Pages of a project that is gone close with it. */
  async watch<T extends Access>(workspaceId: string, read: Promise<T>): Promise<T> {
    let answer: T;
    try { answer = await read; }
    catch (reason) { if (teamAccessDenied(reason)) await this.limit(workspaceId, null, []); throw reason; }
    // An answer for the account before this one says nothing about the new one.
    if (await this.member(workspaceId).catch(() => null) === answer.member.id) await this.limit(workspaceId, answer.member.revokedAt ? null : answer.member.id, answer.projects.map(project => project.id));
    return answer;
  }

  /** A sign-out, another account or a removed membership. What the server said before was about the old one. */
  async connectionChanged(workspaceId: string): Promise<void> {
    this.access.delete(workspaceId);
    const memberId = await this.member(workspaceId).catch(() => null);
    await this.end(owner => owner.workspaceId === workspaceId && owner.memberId !== memberId);
  }

  private async limit(workspaceId: string, memberId: string | null, projectIds: string[]): Promise<void> {
    this.access.set(workspaceId, { memberId, projects: new Set(projectIds) });
    await this.end(owner => owner.workspaceId === workspaceId && !this.permits(owner));
  }

  private permits({ workspaceId, projectId, memberId }: TeamBrowserOwner): boolean {
    const known = this.access.get(workspaceId);
    return !known || known.memberId === memberId && known.projects.has(projectId);
  }

  private async end(gone: (owner: TeamBrowserOwner) => boolean): Promise<void> {
    for (const key of [...this.titles.keys()]) if (gone(teamCardOf(key)!.owner)) this.titles.delete(key);
    try { await this.browser()?.endCards(owner => owner.kind === 'team' && gone(owner)); }
    catch { console.error('[Branchloom] Die Sitzung einer Teamkarte ließ sich nicht leeren.'); }
  }

  private async allowed(key: string): Promise<{ owner: TeamBrowserOwner; cardId: string }> {
    const card = teamCardOf(key);
    if (!card) throw new Error('Diese Karte gibt es nicht.');
    await this.requireAccess(card.owner);
    return card;
  }

  private async requireAccess(owner: TeamBrowserOwner): Promise<void> {
    if (await this.member(owner.workspaceId) !== owner.memberId || !this.permits(owner)) throw new Error('Du hast auf dieses Teamprojekt keinen Zugriff mehr.');
  }

  /** This device starts no preview for a shared card, so there is no run and no version to name. */
  private known({ owner, cardId }: { owner: TeamBrowserOwner; cardId: string }): CardPageState {
    const key = browserOwnerKey(owner), read = (sql: string, ...values: string[]) => (this.db.prepare(sql).get(...values) as { address: string } | undefined)?.address ?? null;
    const last = read('SELECT address FROM team_card_pages WHERE owner = ? AND card_id = ?', key, cardId), home = read('SELECT address FROM team_start_pages WHERE owner = ?', key);
    const next: CardPageState['next'] = last && this.free(last) ? { source: 'card', url: last } : home && this.free(home) ? { source: 'project', url: home } : { source: 'none', url: null };
    return { next, run: null, canStart: false, home };
  }

  /** The preview of a local card stays with that card. */
  private free(address: string): boolean { return !isLocalDevUrl(address) || this.ports.cardOn(Number(new URL(address).port)) === null; }
}

/** One door for local and shared cards. The name of the card says which of the two it is. */
export function joinCardPages(local: CardPages, team: TeamCardPages) {
  const shared = (key: string) => teamCardOf(key) !== null;
  return {
    state: (key: string) => shared(key) ? team.state(key) : local.state(key),
    open: (input: OpenCardPageInput) => shared(input.cardId) ? team.open(input) : local.open(input),
    visited: (key: string, address: string) => shared(key) ? team.visited(key, address) : local.visited(key, address),
    forget: (owner: BrowserOwner) => { if (owner.kind === 'team') team.forget(owner); else if (owner.kind === 'project') local.forget(owner.projectId); },
    setHome: ({ projectId, address, team: scope }: StartPageInput) => scope ? team.setHome({ kind: 'team', projectId, workspaceId: scope.workspaceId, memberId: scope.memberId }, address) : local.setHome({ projectId, address }),
  };
}
