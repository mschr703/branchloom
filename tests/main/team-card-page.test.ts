import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardPages } from '../../src/main/card-page';
import type { DevEnvironmentRunner } from '../../src/main/dev-environment';
import { markCardPage } from '../../src/main/page-mark';
import { StudioStore } from '../../src/main/store';
import { joinCardPages, TeamCardPages } from '../../src/main/team-card-page';
import { browserOwnerKey, browserOwnerOf, teamCardKey, teamCardOf, type BrowserOwner, type TeamBrowserOwner } from '../../src/shared/browser-space';

const ada: TeamBrowserOwner = { kind: 'team', workspaceId: 'club', projectId: 'shop', memberId: 'ada' }, ben = { ...ada, memberId: 'ben' }, other = { ...ada, projectId: 'garden' };
const key = teamCardKey(ada, 'card-1');
const workspace = (projects = ['shop', 'garden'], id = 'ada') => ({ member: { id, revokedAt: null }, projects: projects.map(project => ({ id: project })) });
let root: string, db: Database.Database, members: Map<string, string>, busy: Map<number, string>, pages: TeamCardPages, spaces: BrowserOwner[], ended: string[];
const openCard = vi.fn(async () => undefined);
const browser = { openCard, endCards: async (gone: (owner: BrowserOwner) => boolean) => { for (const owner of spaces) if (gone(owner)) ended.push(browserOwnerKey(owner)); } };
const build = () => new TeamCardPages(db, { cardOn: port => busy.get(port) ?? null }, () => browser as never, async id => members.get(id) ?? null);
const next = async (card = key) => { const { source, url } = (await pages.state(card)).next; return [source, url]; };
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'team-card-page-')); db = new Database(join(root, 'studio.sqlite')); members = new Map([['club', 'ada']]); busy = new Map(); spaces = [{ kind: 'none' }, { kind: 'project', projectId: 'shop' }, ada, other]; ended = []; openCard.mockClear(); pages = build(); });
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

describe('the name of a shared card', () => {
  it('reads back what it was made of, and is never a local card', () => {
    const odd = { ...ada, workspaceId: 'a:b', projectId: 'c/d%' };
    expect(teamCardOf(teamCardKey(odd, 'x:y'))).toEqual({ owner: odd, cardId: 'x:y' });
    for (const local of ['card-1', '0b7e2f0c-7a3b-4c69-9a57-1f1d2f3a4b5c', '', 'team:club', 'team:club:shop:ada', 'team:club:shop:ada:', 'project:shop:ada:x', 'team:a:b:c:d:e']) expect(teamCardOf(local)).toBeNull();
    for (const owner of spaces) expect(browserOwnerOf(browserOwnerKey(owner))).toEqual(owner);
    expect(browserOwnerOf('else:a')).toBeNull();
    expect(() => teamCardKey({ ...ada, memberId: '' }, 'card-1')).toThrow(); expect(() => teamCardKey(ada, '')).toThrow();
  });
});

describe('the address next to a shared card', () => {
  it('is what the card showed last, then the start page of the project, otherwise an empty choice', async () => {
    expect(await next()).toEqual(['none', null]);
    expect(await pages.open({ cardId: key, address: null, title: 'Suche' })).toMatchObject({ next: { source: 'none' }, run: null, canStart: false });
    expect(openCard).not.toHaveBeenCalled();
    expect(await pages.setHome(ada, 'localhost:5173')).toBe('http://localhost:5173/');
    expect(await next()).toEqual(['project', 'http://localhost:5173/']);
    await pages.open({ cardId: key, address: null, title: 'Suche' });
    expect(openCard).toHaveBeenLastCalledWith(ada, { cardId: key, title: 'Suche', url: 'http://localhost:5173/', runId: null, keep: true });
    pages.visited(key, 'http://localhost:5173/konto');
    expect(await next()).toEqual(['card', 'http://localhost:5173/konto']); expect(await next(teamCardKey(ada, 'card-2'))).toEqual(['project', 'http://localhost:5173/']);
    expect(await pages.setHome(ada, null)).toBeNull(); expect((await pages.state(key)).home).toBeNull();
  });

  it('stays with this member and this project', async () => {
    pages.visited(key, 'https://preview.example/a'); await pages.setHome(ada, 'https://start.example/');
    expect(await next(teamCardKey(other, 'card-1'))).toEqual(['none', null]);
    members.set('club', 'ben'); expect(await next(teamCardKey(ben, 'card-1'))).toEqual(['none', null]);
  });

  it('survives a restart, without queries and tokens', async () => {
    pages.visited(key, 'https://preview.example/seite?code=1#access_token=geheim'); pages.visited(teamCardKey(ada, 'card-2'), 'https://preview.example/#/liste?token=geheim');
    db.close(); db = new Database(join(root, 'studio.sqlite')); pages = build();
    expect(await next()).toEqual(['card', 'https://preview.example/seite']); expect(await next(teamCardKey(ada, 'card-2'))).toEqual(['card', 'https://preview.example/#/liste']);
    expect(JSON.stringify(db.prepare('SELECT * FROM team_card_pages').all())).not.toMatch(/geheim|code=1/u);
  });

  it('leaves the preview of a local card to that card', async () => {
    pages.visited(key, 'http://127.0.0.1:41001/a'); await pages.setHome(ada, 'http://127.0.0.1:41002/');
    busy.set(41001, 'local-card'); expect(await next()).toEqual(['project', 'http://127.0.0.1:41002/']);
    busy.set(41002, 'local-card'); expect(await next()).toEqual(['none', null]);
    await expect(pages.open({ cardId: key, address: 'localhost:41001' })).rejects.toThrow('gehört zur Vorschau einer anderen Karte');
    pages.visited(key, 'http://127.0.0.1:41002/b'); busy.clear(); expect(await next()).toEqual(['card', 'http://127.0.0.1:41001/a']);
  });

  it('refuses what is not a web page, and remembers nothing of it', async () => {
    for (const address of ['file:///etc/passwd', 'javascript:alert(1)', 'https://a:b@c.example', '/konto']) await expect(pages.open({ cardId: key, address })).rejects.toThrow();
    await expect(pages.setHome(ada, 'file:///etc')).rejects.toThrow(); await expect(pages.open({ cardId: 'card-1', address: null })).rejects.toThrow('gibt es nicht');
    pages.visited(key, 'about:blank'); pages.visited('card-1', 'https://preview.example/'); expect(await next()).toEqual(['none', null]);
    expect(openCard).not.toHaveBeenCalled();
  });

  it('is forgotten with the browser data of the project, but the chosen start page stays', async () => {
    pages.visited(key, 'https://preview.example/a'); pages.visited(teamCardKey(other, 'card-9'), 'https://garden.example/'); await pages.setHome(ada, 'https://start.example/');
    pages.forget(ada);
    expect(await next()).toEqual(['project', 'https://start.example/']); expect(await next(teamCardKey(other, 'card-9'))).toEqual(['card', 'https://garden.example/']);
  });

  it('keeps the newest addresses only', async () => {
    for (let index = 0; index < 205; index++) pages.visited(teamCardKey(ada, `card-${index}`), `https://preview.example/${index}`);
    pages.visited(teamCardKey(ada, 'card-5'), 'https://preview.example/again'); pages.visited(teamCardKey(ada, 'card-new'), 'https://preview.example/new');
    expect(db.prepare('SELECT count(*) AS n FROM team_card_pages').get()).toEqual({ n: 200 });
    expect((await next(teamCardKey(ada, 'card-5')))[0]).toBe('card'); expect((await next(teamCardKey(ada, 'card-6')))[0]).toBe('none');
  });

  it('keeps the title while the page moves on in its own window', async () => {
    await pages.open({ cardId: key, address: 'https://preview.example/', title: ' Suche ' }); await pages.open({ cardId: key, address: 'https://preview.example/b' });
    expect(openCard).toHaveBeenLastCalledWith(ada, { cardId: key, title: 'Suche', url: 'https://preview.example/b', runId: null });
  });
});

describe('losing access', () => {
  it('needs the membership that is saved on this device', async () => {
    await expect(pages.state(teamCardKey(ben, 'card-1'))).rejects.toThrow('keinen Zugriff mehr'); await expect(pages.open({ cardId: teamCardKey(ben, 'card-1'), address: 'https://a.example' })).rejects.toThrow('keinen Zugriff mehr');
    members.clear(); await expect(pages.open({ cardId: key, address: 'https://a.example' })).rejects.toThrow('keinen Zugriff mehr'); await expect(pages.setHome(ada, 'https://a.example')).rejects.toThrow('keinen Zugriff mehr');
    expect(openCard).not.toHaveBeenCalled();
  });

  it('closes the pages of a project the member may no longer see, and only those', async () => {
    const answer = workspace(['garden']);
    expect(await pages.watch('club', Promise.resolve(answer))).toBe(answer);
    expect(ended).toEqual(['team:club:shop:ada']);
    await expect(pages.open({ cardId: key, address: 'https://a.example' })).rejects.toThrow('keinen Zugriff mehr'); expect(await next(teamCardKey(other, 'card-1'))).toEqual(['none', null]);
    // Access given back works again at once.
    await pages.watch('club', Promise.resolve(workspace())); expect(await next()).toEqual(['none', null]);
  });

  it('closes everything of a team that refuses this member', async () => {
    await expect(pages.watch('club', Promise.reject(new Error('Team access was revoked or is unavailable.')))).rejects.toThrow('revoked');
    expect(ended).toEqual(['team:club:shop:ada', 'team:club:garden:ada']); await expect(pages.state(key)).rejects.toThrow('keinen Zugriff mehr');
  });

  it('closes nothing because of an outage or an answer for another account', async () => {
    for (const reason of ['Coordinator is unavailable.', 'Coordinator request failed (HTTP 503).']) await expect(pages.watch('club', Promise.reject(new Error(reason)))).rejects.toThrow(reason);
    await pages.watch('club', Promise.resolve(workspace([], 'ben'))); await pages.watch('else', Promise.resolve(workspace([])));
    expect(ended).toEqual([]); expect(await next()).toEqual(['none', null]);
  });

  it('closes with the sign-out and with a change of the account', async () => {
    await pages.connectionChanged('club'); expect(ended).toEqual([]);
    members.set('club', 'ben'); await pages.connectionChanged('club'); expect(ended).toEqual(['team:club:shop:ada', 'team:club:garden:ada']);
    ended = []; members.clear(); await pages.connectionChanged('club'); expect(ended).toHaveLength(2);
    // What the server said about the old session does not hold for the new one.
    members.set('club', 'ada'); await expect(pages.watch('club', Promise.reject(new Error('Team access was revoked.')))).rejects.toThrow(); await pages.connectionChanged('club'); expect(await next()).toEqual(['none', null]);
  });

  it('passes the answer on, even if a session cannot be cleared', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined), broken = new TeamCardPages(db, { cardOn: () => null }, () => ({ openCard, endCards: async () => { throw new Error('busy'); } }) as never, async () => 'ada');
    const answer = workspace(['garden']); expect(await broken.watch('club', Promise.resolve(answer))).toBe(answer); expect(said).toHaveBeenCalledOnce(); said.mockRestore();
  });
});

describe('local and shared cards behind one door', () => {
  it('never mixes the two, not even with the same ID', async () => {
    const store = new StudioStore(join(root, 'local.sqlite')), projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
    const local = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Suche' }).id;
    const door = joinCardPages(new CardPages(store, { card: () => null } as unknown as DevEnvironmentRunner, { cardOn: () => null }, () => browser as never), pages), shared = teamCardKey({ ...ada, projectId }, local);
    const at = async (id: string) => (await door.state(id)).next.url;
    door.visited(local, 'https://local.example/'); door.visited(shared, 'https://shared.example/');
    expect([await at(local), await at(shared)]).toEqual(['https://local.example/', 'https://shared.example/']);
    await door.open({ cardId: local, address: null }); expect(openCard).toHaveBeenLastCalledWith({ kind: 'project', projectId }, expect.objectContaining({ cardId: local, title: 'Suche' }));
    await door.open({ cardId: shared, address: null, title: 'Im Team' }); expect(openCard).toHaveBeenLastCalledWith({ ...ada, projectId }, expect.objectContaining({ cardId: shared, title: 'Im Team' }));
    await door.setHome({ projectId, address: 'https://home.example/', team: { workspaceId: 'club', memberId: 'ada' } });
    expect((await door.state(local)).home).toBeNull(); expect((await door.state(shared)).home).toBe('https://home.example/');
    door.forget({ kind: 'project', projectId }); expect([await at(local), await at(shared)]).toEqual([null, 'https://shared.example/']);
    door.forget({ kind: 'none' }); door.forget({ ...ada, projectId }); expect(await at(shared)).toBe('https://home.example/');
    store.close();
  });

  it('claims no tested version for a page next to a shared card', async () => {
    const mark = await markCardPage({ card: id => teamCardOf(id), run: () => null, worktree: () => null, point: async () => ({ head: 'abc', dirty: false }), browser: { mark: async () => ({ spot: { element: null, width: 800, height: 600 }, url: 'http://localhost:5173/konto?token=geheim' }) } }, { cardId: key, whole: true });
    expect(mark).toEqual({ cardId: key, url: 'http://localhost:5173/konto', element: null, width: 800, height: 600, version: null });
  });
});
