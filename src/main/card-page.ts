import type Database from 'better-sqlite3';
import type { CardPageState } from '../shared/card-page';
import type { StudioBrowser } from './browser';
import { isLocalDevUrl, isSafeBrowserUrl, normalizeBrowserAddress } from './browser-policy';
import type { CardPreviewPorts } from './browser-sessions';
import { devEnvironmentProfile, type DevEnvironmentRunner } from './dev-environment';
import type { StudioStore } from './store';

export function installCardPages(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_pages (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, own INTEGER NOT NULL CHECK (own IN (0, 1)), address TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_start_pages (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, address TEXT NOT NULL);`);
}

/** Route only. Queries and other fragments often carry a login or a token. */
function route(url: URL): string {
  const fragment = /^#!?\/[^?]*/u.exec(url.hash)?.[0] ?? '';
  return url.pathname + fragment;
}

/** An address fit for notes and lists. */
export function pageAddress(address: string): string { const url = new URL(address); return url.origin + route(url); }

/** Decides what a card shows next to its work. Every answer is worked out anew, because ports move on to other cards. */
export class CardPages {
  constructor(private readonly store: StudioStore, private readonly runner: Pick<DevEnvironmentRunner, 'card'>, private readonly ports: Pick<CardPreviewPorts, 'cardOn'>, private readonly browser: () => Pick<StudioBrowser, 'openCard'> | null) {}

  state(cardId: string): CardPageState {
    const { projectId, archivedAt } = this.store.card(cardId), run = this.runner.card(cardId), ready = run?.managed && run.state === 'ready' ? run : null;
    const home = (this.store.db.prepare('SELECT address FROM project_start_pages WHERE project_id = ?').get(projectId) as { address: string } | undefined)?.address ?? null;
    const last = this.store.db.prepare('SELECT own, address FROM card_pages WHERE card_id = ?').get(cardId) as { own: number; address: string } | undefined;
    const known = !last ? null : !last.own ? last.address : ready && new URL(`.${last.address}`, ready.url).href;
    const next: CardPageState['next'] = known && this.free(cardId, known) ? { source: 'card', url: known } : ready ? { source: 'preview', url: ready.url }
      : home && this.free(cardId, home) ? { source: 'project', url: home } : { source: 'none', url: null };
    return { next, run, canStart: !archivedAt && devEnvironmentProfile(this.store, projectId) !== null, home };
  }

  /** Without an address the card decides. A path belongs to its running preview. */
  async open({ cardId, address }: { cardId: string; address: string | null }): Promise<CardPageState> {
    const card = this.store.card(cardId), state = this.state(cardId), { run } = state, own = run?.managed && run.state === 'ready' ? run : null;
    let url = state.next.url;
    if (address !== null) {
      if (address.startsWith('/') && !own) throw new Error('Die Vorschau dieser Karte läuft nicht. Starte sie oder gib eine ganze Adresse ein.');
      url = normalizeBrowserAddress(address.startsWith('/') ? new URL(`.${address}`, own!.url).href : address);
      if (!this.free(cardId, url)) throw new Error('Diese Adresse gehört zur Vorschau einer anderen Karte.');
    }
    const browser = this.browser();
    if (url && !browser) throw new Error('Die Webvorschau ist nicht verfügbar.');
    if (url) await browser!.openCard({ kind: 'project', projectId: card.projectId }, { cardId, title: card.title, url, runId: own && new URL(url).origin === new URL(own.url).origin ? own.id : null, ...(address === null && { keep: true as const }) });
    return address === null ? state : this.state(cardId);
  }

  /** Called for every page a card really showed. */
  visited(cardId: string, address: string): void {
    if (address.length > 2048 || !isSafeBrowserUrl(address) || !this.free(cardId, address)) return;
    const url = new URL(address), run = this.runner.card(cardId), own = run !== null && url.origin === new URL(run.url).origin;
    this.store.db.prepare('INSERT INTO card_pages (card_id, own, address) SELECT id, ?, ? FROM cards WHERE id = ? ON CONFLICT(card_id) DO UPDATE SET own = excluded.own, address = excluded.address')
      .run(own ? 1 : 0, own ? route(url) : pageAddress(address), cardId);
  }

  /** The addresses its cards showed last. The start page is a choice of the person and stays. */
  forget(projectId: string): void { this.store.db.prepare('DELETE FROM card_pages WHERE card_id IN (SELECT id FROM cards WHERE project_id = ?)').run(projectId); }

  setHome({ projectId, address }: { projectId: string; address: string | null }): string | null {
    this.store.project(projectId);
    if (address === null) { this.store.db.prepare('DELETE FROM project_start_pages WHERE project_id = ?').run(projectId); return null; }
    const url = normalizeBrowserAddress(address);
    this.store.db.prepare('INSERT INTO project_start_pages (project_id, address) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET address = excluded.address').run(projectId, url);
    return url;
  }

  private free(cardId: string, address: string): boolean {
    if (!isLocalDevUrl(address)) return true;
    const owner = this.ports.cardOn(Number(new URL(address).port));
    return owner === null || owner === cardId;
  }
}
