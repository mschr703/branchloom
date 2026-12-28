import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { givePictures } from '../../src/main/card-feedback';
import { removeFolder } from '../../src/main/remove-folder';
import { keepStudioPictures, pagePair, resultPicture, resultPictures } from '../../src/main/result-pictures';
import { cardProof, readClaims, recordClaims, rememberAsked, settleProof } from '../../src/main/run-proof';
import { StudioStore } from '../../src/main/store';
import type { ResultPictureScope } from '../../src/shared/result-pictures';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();
/** Stands in for the picture library of Electron and tells how wide the picture was wanted. */
const shrink = vi.fn((picture: Buffer, width: number) => Buffer.from(`${picture}@${width}`));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-result-pictures-'));
  onTestFinished(() => removeFolder(root));
  const path = join(root, 'studio.sqlite');
  let store = new StudioStore(path);
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path: root }), columnId = store.snapshot(project.id).columns[0]!.id;
  const agent = store.saveAgent({ name: 'Mira', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const card = () => store.createCard({ projectId: project.id, columnId, title: 'Shop' }).id;
  const run = (cardId: string, minute: number) => {
    const { id } = store.createSession({ cardId, agentId: agent.id });
    store.finishSession(id, 'exited', 0);
    store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(at(minute), id);
    return id;
  };
  const page = (cardId: string, id: string, minute: number, { url = 'http://127.0.0.1:4173/shop', width = 1280, picture = `page ${id}` as string | null } = {}) => store.db.prepare(`INSERT INTO card_qa_reports
    (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json, screenshot_png, viewport_width, viewport_height) VALUES (?, ?, ?, ?, ?, ?, 'passed', '[]', ?, ?, 800)`)
    .run(id, cardId, project.id, url, at(minute), at(minute), picture && Buffer.from(picture), width);
  const proof = (cardId: string, runId: string, minute: number, { source = 'browser', team = null as null | { workspaceId: string; memberId: string }, picture = `proof ${minute}` as string | null } = {}) => store.db.prepare(`INSERT INTO design_card_proofs
    (run_id, session_id, project_id, workspace_id, member_id, revision, card_id, card_title, captured_at, source, png) VALUES (?, ?, ?, ?, ?, 1, ?, 'Shop', ?, ?, ?)`)
    .run(runId, team ? null : runId, project.id, team?.workspaceId ?? null, team?.memberId ?? null, cardId, at(minute), source, picture && Buffer.from(picture));
  const studio = (cardId: string, runId: string, minutes: [number | null, number], { view = 'Edit', workspaceId = undefined as string | undefined } = {}) => {
    const shot = (minute: number) => ({ view, picture: Buffer.from(`game ${minute}`), takenAt: at(minute) });
    keepStudioPictures(store.db, { projectId: project.id, cardId, runId, workspaceId }, { ...(minutes[0] !== null && { before: shot(minutes[0]) }), after: shot(minutes[1]) }, shrink);
  };
  const taken = (cardId: string, minute: number, workspaceId?: string) => {
    const file = join(root, `${randomUUID()}.jpg`);
    writeFileSync(file, `person ${minute}`);
    givePictures(store, { cardId, workspaceId }, [{ path: file, said: 'Too dark', marked: false, takenAt: at(minute) }]);
  };
  const look = (cardId: string, runId: string, team?: ResultPictureScope['team']) => {
    const scope = { projectId: project.id, ...(team && { team }) }, found = resultPictures(store, { ...scope, runs: [{ cardId, runId }] })[0];
    if (!found) return null;
    const read = (shot: typeof found.after | undefined) => shot && [shot.source, Buffer.from(resultPicture(store, { ...scope, cardId, id: shot.id, source: shot.source }, picture => picture).split(',')[1]!, 'base64').toString(), shot.takenAt];
    return { before: read(found.before)?.slice(0, 2), after: read(found.after)!.slice(0, 2) };
  };
  return { get store() { return store; }, restart: () => { store.close(); store = new StudioStore(path); }, project, card, run, page, proof, studio, taken, look };
}

it('credits a picture only when a Studio or design shot belongs to that run, independently of the day view', async () => {
  const f = fixture(), card = f.card();
  const claim = async (id: string) => {
    rememberAsked(f.store, id, []);
    recordClaims(f.store, id, readClaims(['Shop | shown | picture | Shops with hats']));
    expect(await settleProof(f.store, id)).toBe(true);
    return cardProof(f.store, card)?.points[0]?.state;
  };
  const old = f.run(card, 1);
  f.proof(card, old, 2);
  f.studio(card, old, [null, 3]);
  const manual = f.run(card, 4);
  f.page(card, 'manual', 5, { url: 'http://127.0.0.1:4173/unrelated' });
  expect(f.look(card, manual)?.after).toEqual(['page', 'page manual']);
  expect(await claim(manual)).toBe('unproven');
  const studio = f.run(card, 6);
  f.studio(card, studio, [null, 7]);
  expect(await claim(studio)).toBe('shown');
  const design = f.run(card, 8);
  f.proof(card, design, 9);
  f.page(card, 'another', 10, { url: 'http://127.0.0.1:4173/unrelated' });
  expect(await claim(design)).toBe('shown');
});

it('pairs the page after the run with the same page before it', () => {
  const shot = (id: string, minute: number, { requestedUrl = 'http://127.0.0.1:4173/shop?token=1', viewportWidth = 1280 } = {}) => ({ id, requestedUrl, viewportWidth, viewportHeight: 800, takenAt: at(minute) });
  const ids = (rows: ReturnType<typeof shot>[]) => { const found = pagePair(rows, at(30)); return found && [found.before?.id, found.after.id]; };
  expect(ids([shot('old', 10), shot('before', 20), shot('after', 40), shot('phone', 45, { viewportWidth: 430 })])).toEqual(['before', 'after']);
  expect(ids([shot('other page', 20, { requestedUrl: 'http://127.0.0.1:4173/' }), shot('other size', 21, { viewportWidth: 1024 }), shot('after', 40)])).toEqual([undefined, 'after']);
  expect(ids([shot('before', 20)])).toBeNull();
  expect(ids([shot('login', 40, { requestedUrl: 'http://user:secret@127.0.0.1/' })])).toBeNull();
});

it('shows only pictures that were really taken, and nothing for a lone one from before', () => {
  const f = fixture(), bare = f.card(), early = f.card(), shop = f.card();
  expect(f.look(bare, f.run(bare, 30))).toBeNull();
  f.taken(early, 10); f.page(early, 'early', 20);
  expect(f.look(early, f.run(early, 30))).toBeNull();
  f.page(shop, 'before', 20); f.page(shop, 'after', 40); f.page(shop, 'unsaved', 41, { picture: null });
  expect(f.look(shop, f.run(shop, 30))).toEqual({ before: ['page', 'page before'], after: ['page', 'page after'] });
  // A run of another card, or none at all, gives nothing away.
  expect(f.look(shop, f.run(bare, 30))).toBeNull();
  expect(f.look(shop, 'nobody')).toBeNull();
});

it('compares the game with how the agent found it, or with the end of the run before', () => {
  const f = fixture(), card = f.card(), first = f.run(card, 10), second = f.run(card, 30), third = f.run(card, 50);
  f.studio(card, first, [11, 15]);
  expect(f.look(card, first)).toEqual({ before: ['studio', 'game 11@1280'], after: ['studio', 'game 15@1280'] });
  f.studio(card, second, [null, 35]);
  expect(f.look(card, second)).toEqual({ before: ['studio', 'game 15@1280'], after: ['studio', 'game 35@1280'] });
  f.studio(card, third, [null, 55], { view: 'Client' });
  expect(f.look(card, third)).toEqual({ before: undefined, after: ['studio', 'game 55@1280'] });
  f.restart();
  expect(f.look(card, first)?.after).toEqual(['studio', 'game 15@1280']);
});

it('takes the picture of the person when nothing else shows how it was', () => {
  const f = fixture(), card = f.card(), run = f.run(card, 30);
  f.taken(card, 10); f.taken(card, 20); f.taken(card, 45); f.studio(card, run, [null, 40]);
  expect(f.look(card, run)).toEqual({ before: ['person', 'person 20'], after: ['studio', 'game 40@1280'] });
  // A real pair says more than a single picture of the page.
  f.page(card, 'page', 41);
  f.studio(card, run, [31, 42]);
  expect(f.look(card, run)).toEqual({ before: ['studio', 'game 31@1280'], after: ['studio', 'game 42@1280'] });
});

it('uses screenshots of the agent, but never one taken in another way as the picture before', () => {
  const f = fixture(), card = f.card(), runs = [10, 30, 50, 70].map(minute => f.run(card, minute));
  f.proof(card, runs[0]!, 15); f.proof(card, runs[1]!, 35); f.proof(card, runs[2]!, 55, { source: 'agent' }); f.proof(card, runs[3]!, 75, { source: 'missing', picture: null });
  expect(f.look(card, runs[1]!)).toEqual({ before: ['agent', 'proof 15'], after: ['agent', 'proof 35'] });
  expect(f.look(card, runs[2]!)).toEqual({ before: undefined, after: ['agent', 'proof 55'] });
  expect(f.look(card, runs[3]!)).toBeNull();
});

it('knows in a team only the runs that this member started on this computer', () => {
  const f = fixture(), card = randomUUID(), me = { workspaceId: 'space', memberId: 'me' };
  f.store.db.prepare(`INSERT INTO local_team_usage (workspace_id, project_id, actor_id, device_id, run_id, card_id, started_at) VALUES ('space', ?, 'me', 'device', 'mine', ?, ?)`).run(f.project.id, card, at(30));
  f.taken(card, 20, 'space'); f.taken(card, 25);
  f.studio(card, 'mine', [null, 40], { workspaceId: 'space' });
  expect(f.look(card, 'mine', me)).toEqual({ before: ['person', 'person 20'], after: ['studio', 'game 40@1280'] });
  f.studio(card, 'of a colleague', [31, 41], { workspaceId: 'space' });
  for (const [run, team] of [['of a colleague', me], ['mine', { ...me, memberId: 'nino' }], ['mine', { ...me, workspaceId: 'other' }], ['mine', undefined]] as const) expect(f.look(card, run, team)).toBeNull();
  const { after } = resultPictures(f.store, { projectId: f.project.id, team: me, runs: [{ cardId: card, runId: 'mine' }] })[0]!;
  expect(() => resultPicture(f.store, { projectId: f.project.id, cardId: card, ...after }, shrink)).toThrow('gibt es nicht mehr');
});

it('makes pictures for the margin small and keeps no more than 80 of a project', () => {
  const f = fixture(), card = f.card(), run = f.run(card, 30);
  f.page(card, 'after', 40);
  const input = { projectId: f.project.id, cardId: card, id: 'after', source: 'page' as const };
  expect(atob(resultPicture(f.store, { ...input, small: true }, shrink).split(',')[1]!)).toBe('page after@360');
  expect(resultPicture(f.store, input, shrink)).toMatch(/^data:image\/jpeg;base64,/);
  for (const wrong of [{ id: 'gone' }, { cardId: 'other' }, { projectId: 'other' }]) expect(() => resultPicture(f.store, { ...input, ...wrong }, shrink)).toThrow('gibt es nicht mehr');
  for (let index = 0; index < 45; index++) f.studio(card, `run ${index}`, [index, index + 0.5]);
  expect(f.store.db.prepare('SELECT count(*) FROM studio_pictures').pluck().get()).toBe(80);
  expect(f.store.db.prepare("SELECT count(*) FROM studio_pictures WHERE run_id = 'run 4'").pluck().get()).toBe(0);
  expect(run).toBeTruthy();
});

it('goes with its card and does not stand in the way of deleting it', () => {
  const f = fixture(), card = f.card();
  f.studio(card, 'run', [1, 2]); f.studio(card, 'team run', [1, 2], { workspaceId: 'space' });
  expect(cardLinks(f.store.db, f.project.id, card, true)).toMatchObject({ proofs: 0, other: false });
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(card);
  // The one of the team server only shares the number.
  expect(f.store.db.prepare('SELECT run_id FROM studio_pictures').pluck().all()).toEqual(['team run', 'team run']);
});
