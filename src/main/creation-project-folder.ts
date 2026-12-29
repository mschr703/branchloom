import { isAbsolute, relative } from 'node:path';
import { COPY_NO_FOLDER, creationEndings, fileEnding, fitsNeed, seriesOf, type CardNeed, type Creation, type CreationScope, type ProjectCopy } from '../shared/creations';
import { fileName } from './creation-files';
import type { PlaceWish } from './creation-project-copy';
import type { StudioStore } from './store';
import { TeamMemberDevice } from './team-member-device';

export const KEPT_CLEAN = 'Diesen Ordner pflegt Branchloom für die Agenten. Häng die Fassung an eine Karte, dann baut der Agent sie ein.';

/** The folder that GitHub filled for the runs of this member. One more file in it and none of them would start. */
function filledFolder({ db }: Pick<StudioStore, 'db'>, scope: string): string | undefined {
  const known = db.prepare("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('device_repository_selections', 'device_repository_checkouts')").pluck().get();
  return known === 2 ? db.prepare('SELECT path FROM device_repository_selections JOIN device_repository_checkouts USING (scope, repository_id, user_id) WHERE scope = ?').pluck().get(scope) as string | undefined : undefined;
}

const within = (folder: string, path: string) => { const way = relative(folder, path); return !way.startsWith('..') && !isAbsolute(way); };

/** Where the files of this project lie on this device, or why nobody puts one there by hand. */
export function projectFolder(store: Pick<StudioStore, 'db' | 'project' | 'appDataDirectory'>, { projectId, team }: CreationScope): { root: string; why?: undefined } | { root?: undefined; why: string } {
  if (!team) return { root: store.project(projectId).path };
  const own = new TeamMemberDevice(store.db).checkout(team.workspaceId, projectId, team.expectedMemberId), filled = filledFolder(store, JSON.stringify([team.workspaceId, projectId, team.expectedMemberId]));
  // Branchloom makes a copy of its own for a team without a repository, and one of each state that somebody reviews.
  if (own ? within(store.appDataDirectory, own) || filled && !relative(own, filled) : filled) return { why: KEPT_CLEAN };
  return own ? { root: own } : { why: COPY_NO_FOLDER };
}

const pictures = [...creationEndings.picture, 'svg', 'gif'], roblox = ['rbxmx', 'rbxm'], models = [...creationEndings.model.filter(ending => !roblox.includes(ending)), 'gltf'];
const alike = (ending: string) => [pictures, creationEndings.sound, roblox, models].find(all => all.includes(ending)) ?? [ending];
const plain = (ending: string) => ending === 'jpeg' ? 'jpg' : ending;

/** What is known about the place for a version: where it already lies, and which placeholder waits for it. */
export function placeWish(item: Creation, ending: string, { items, needs, copies, known }: { items: readonly Creation[]; needs: readonly CardNeed[]; copies: readonly ProjectCopy[]; known: PlaceWish['known'] }): PlaceWish {
  const series = new Set(seriesOf(item, items).map(({ id }) => id)), lie = copies.filter(({ creationId, path, state }) => series.has(creationId) && plain(fileEnding(path)) === plain(ending) && state !== 'gone');
  const placed = needs.filter(({ place }) => place), given = placed.filter(({ creationId }) => creationId && series.has(creationId));
  // On a card without a named need only a single placeholder of this kind can be meant.
  const open = placed.filter(need => !need.creationId && item.cards.includes(need.cardId) && fitsNeed(need.kind, item.kind));
  return { name: fileName(item.name, item.kind), ending, alike: alike(ending), known, earlier: [...lie.filter(({ creationId }) => creationId === item.id), ...lie.filter(({ creationId }) => creationId !== item.id)].map(({ path }) => path),
    hints: (given.length ? given : open.length === 1 ? open : []).map(({ cardId, place }) => ({ cardId, place: place! })) };
}
