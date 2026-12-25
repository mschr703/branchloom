import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ICON_SIDE } from '../shared/icon-svg';
import type { AgentPreset } from '../shared/types';
import { rulePath } from './agent-skills';
import type { StartPictures } from './card-feedback';
import { CreationDesk } from './creation-desk';
import { cardCreations, type CardCreation } from './creations';
import { removeFolder } from './remove-folder';
import type { StartPart } from './start-package';
import type { StudioStore } from './store';

type Store = Pick<StudioStore, 'worktreeBase'>;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, MONTH = 30 * 24 * 60 * 60 * 1000;
/** Windows keeps these names for devices, with every ending. */
const devices = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;

/** A plain name that every system takes. */
export function fileName(name: string): string {
  const plain = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 41).replace(/^-+|-+$/g, '').slice(0, 40);
  return !plain ? 'icon' : devices.test(plain) ? `${plain}-icon` : plain;
}

const cardsFolder = ({ worktreeBase }: Store) => join(dirname(resolve(worktreeBase)), 'creations', 'cards');

/** What the agent of this card gets: the files in a folder of their own, and what to do with them. A look at the start writes nothing. */
export function startCreations(store: Store, cardId: string, items: readonly (CardCreation & { /** Missing while no picture could be made. */ png?: Buffer | null })[], kind: AgentPreset['kind'],
  { look = false, absent = 0 }: { look?: boolean; /** So many hang on the card and did not arrive. */ absent?: number } = {}): StartPictures {
  if (!items.length && !absent) return { part: null, args: [] };
  if (!UUID.test(cardId)) throw new Error('Diese Karte gibt es nicht.');
  const folder = join(cardsFolder(store), cardId), names = new Set<string>(), files = items.map(({ name, svg, png }) => {
    const plain = fileName(name);
    let own = plain;
    for (let number = 2; names.has(own); number++) own = `${plain}-${number}`;
    names.add(own);
    return { name, svg: { file: `${own}.svg`, content: svg as string | Buffer }, png: png && { file: `${own}.png`, content: png } };
  });
  if (!look && files.length) {
    const wanted = files.flatMap(({ svg, png }) => png ? [svg, png] : [svg]), kept = new Set(wanted.map(({ file }) => file));
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) try { if (!kept.has(name)) rmSync(join(folder, name), { force: true }); } catch { /* Something old that stays there stops no start. The agent goes by the names it reads. */ }
    for (const { file, content } of wanted) writeFileSync(join(folder, file), content);
    utimesSync(folder, new Date(), new Date());
  }
  const shown = (count: number): StartPart => ({ id: 'creations', count, folder, ...(files.length > count && { missing: files.length - count }), ...(absent && { absent }), shorter: fewer => shown(Math.min(fewer, count)),
    text: count ? [`The user had these icons made for this task and chose them. Each is there as SVG${files.some(({ png }) => png) ? ` and as PNG with ${ICON_SIDE} × ${ICON_SIDE} pixels, without a background` : ''}:`,
      ...files.slice(0, count).map(({ name, svg, png }) => `- “${name}”: ${join(folder, svg.file)}${png ? ` and ${join(folder, png.file)}` : ''}`),
      files.length > count && `(${files.length - count} more are in the same folder.)`,
      'Copy the ones you need to where this project keeps its pictures, and use them as they are. Do not redraw, recolour or replace them, and do not leave a path to that folder in the project. '
      + 'If they cannot be put to use from here, for example because the engine wants an upload first, say at the end which ones are still missing and where they belong.'].filter(Boolean).join('\n') : '' });
  return { part: shown(files.length), args: kind === 'claude' && files.length ? [`--add-dir=${folder}`, `--disallowedTools=Edit(${rulePath(folder)}/**)`] : [] };
}

/** The same for a card of this device. Its pictures were made when the icons were hung on it. */
export function startCardCreations(store: Pick<StudioStore, 'db' | 'worktreeBase'>, card: { id: string; projectId: string }, kind: AgentPreset['kind'], look = false): StartPictures {
  const desk = new CreationDesk(store), scope = { projectId: card.projectId };
  return startCreations(store, card.id, cardCreations(store, card.id).map(item => ({ ...item, png: desk.picture(scope, item.id) })), kind, { look });
}

/** Every start writes its folder again, so an old one can go. */
export function sweepCreationFiles(store: Store): void {
  const folder = cardsFolder(store);
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) try { if (Date.now() - statSync(join(folder, name)).mtimeMs > MONTH) removeFolder(join(folder, name)); } catch { /* The next start tries again. */ }
}
