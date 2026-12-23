import { createHash, randomUUID } from 'node:crypto';
import { session, type Session } from 'electron';
import { isLocalDevUrl } from './browser-policy';

/** The one session that all projects shared before. Its data stays where it is. */
export const EARLIER_PARTITION = 'persist:jarvis-studio-browser';

/** Which card runs which local preview right now, and who wants to know what a card showed. */
export interface CardPreviewPorts {
  isCurrent(cardId: string, runId: string): boolean;
  cardOn(port: number): string | null;
  visited(cardId: string, address: string): void;
}

/** Hands out one Electron session per owner and per card, all with the same locks. */
export class BrowserSessions {
  private readonly known = new Map<string, Session>();
  private readonly cards = new Map<string, { owner: string; partition: string; run: { runId: string; port: number } | null }>();
  private readonly preventDownload = (event: Electron.Event): void => event.preventDefault();
  constructor(private readonly ports: CardPreviewPorts | null) {}

  /** The earlier session belongs to whoever took it over, otherwise to no project. */
  partition(owner: string, assignedTo: string | null): string {
    return owner === (assignedTo ?? 'none') ? EARLIER_PARTITION : `persist:branchloom-web-${createHash('sha256').update(owner).digest('hex').slice(0, 32)}`;
  }

  /** Kept in memory only. Local ports are given to other cards later, a stored login would travel along. */
  card(owner: string, cardId: string, run: { runId: string; port: number } | null): string {
    const entry = this.cards.get(cardId) ?? { owner, partition: `branchloom-card-preview-${randomUUID()}`, run };
    const fresh = !this.cards.has(cardId);
    if (run) entry.run = run;
    this.cards.set(cardId, entry);
    if (fresh) this.session(entry.partition).webRequest.onBeforeRequest((details, answer) => answer({ cancel: !this.cardMayAsk(cardId, details.url) }));
    return entry.partition;
  }

  session(partition: string): Session {
    const known = this.known.get(partition);
    if (known) return known;
    const own = session.fromPartition(partition);
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    own.setPermissionCheckHandler(() => false);
    own.on('will-download', this.preventDownload);
    this.known.set(partition, own);
    return own;
  }

  async hasLogins(partition: string): Promise<boolean> { return (await this.session(partition).cookies.get({})).length > 0; }

  async clear(partition: string): Promise<void> {
    const own = this.session(partition);
    await own.clearStorageData(); await own.clearCache(); await own.clearAuthCache();
  }

  /** Its cards start over with a new session. */
  async clearCards(owner: string): Promise<void> {
    for (const [cardId, entry] of [...this.cards]) if (entry.owner === owner) { this.cards.delete(cardId); await this.clear(entry.partition); }
  }

  dispose(): void {
    for (const own of this.known.values()) own.removeListener('will-download', this.preventDownload);
    this.known.clear();
  }

  private cardMayAsk(cardId: string, address: string): boolean {
    const own = this.cards.get(cardId);
    let url: URL;
    try { url = new URL(address); } catch { return false; }
    const local = isLocalDevUrl(address.replace(/^ws/u, 'http'));
    if (!local) return true;
    const port = Number(url.port || (/^(?:https|wss):$/u.test(url.protocol) ? 443 : 80));
    if (!own || !this.ports) return false;
    if (port === own.run?.port) return this.ports.isCurrent(cardId, own.run.runId);
    const other = this.ports.cardOn(port);
    return other === null || other === cardId;
  }
}
