// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileFolders } from '../../src/renderer/components/BlockFiles';
import { BuildingBlocks } from '../../src/renderer/components/BuildingBlocks';
import { CardBlocks } from '../../src/renderer/components/CardBlocks';
import { ExtensionCatalog } from '../../src/renderer/components/ExtensionCatalog';
import { BLOCKS_CHANGED, SaveBlock } from '../../src/renderer/components/SaveBlock';
import { blockPhrases } from '../../src/renderer/building-block-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { GAME_MODEL, type BlockDraft, type BlockDraftCall, type BlockDraftFile, type BuildingBlock, type CardBlocks as CardView, type CardBlocksInput, type SaveBlockAnswer, type SaveBlockInput } from '../../src/shared/building-blocks';
import { skillDevice } from './skill-shelf-device';

const file = (path: string, extra: Partial<BlockDraftFile> = {}): BlockDraftFile => ({ path, size: 1_000, kind: 'text', source: 'new', ...extra });
const shop: BuildingBlock = { id: 'b1', name: 'Shop', about: 'Mit Warenkorb', from: 'Röstwerk', savedAt: '2026-12-25T10:00:00.000Z', files: 2, size: 2_000, game: null };
const doors: BuildingBlock = { ...shop, id: 'b2', name: 'Türsystem', about: '', from: 'Garden', game: { roots: [], objects: 4, model: true, scripts: [] } };
const own = { projectId: 'pizza' };

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, draft: BlockDraft, saved: BuildingBlock[], given: CardView;
const api = {
  collectBlock: vi.fn(async (call: BlockDraftCall): Promise<BlockDraft | null> => call.action === 'close' ? null : draft),
  blockFile: vi.fn(async ({ path }: { path: string }): Promise<unknown> => path.endsWith('.png') ? { picture: 'data:image/png;base64,AAAA' } : { text: 'const key = "[removed]";\n', cut: false }),
  saveBuildingBlock: vi.fn(async (input: SaveBlockInput): Promise<SaveBlockAnswer> => ({ saved: { ...shop, name: input.name } })),
  buildingBlocks: vi.fn(async () => saved), buildingBlock: vi.fn(async (id: string) => ({ ...saved.find(block => block.id === id)!, list: [file('shop/cart.js', { removed: 1 }), file(GAME_MODEL, { kind: 'binary', removed: 2 })] })),
  changeBuildingBlock: vi.fn(async (input: { action: string; id: string; name?: string; about?: string }) => saved = input.action === 'delete' ? saved.filter(block => block.id !== input.id) : saved.map(block => block.id === input.id ? { ...block, name: input.name!, about: input.about! } : block)),
  useBuildingBlock: vi.fn(async (_: unknown) => ({ cardId: 'new-card' })), cardBlocks: vi.fn(async (_: CardBlocksInput) => given), teamCardBrief: vi.fn(),
  snapshot: vi.fn(), reviewRules: vi.fn(async () => []), gitDefaults: vi.fn(async () => null), designCheck: vi.fn(async () => null), starterCards: vi.fn(async () => ({ cards: [] })),
  extensionCatalog: vi.fn(async () => []), reviewSkills: vi.fn(async () => ({ revision: 0, active: [] })), customRoles: vi.fn(async () => ({ revision: 0, available: [], agents: [], roles: [] })), skillLibrary: skillDevice(),
};
const show = (view: ReactNode, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}>{view}</UiLanguageContext.Provider>));
const label = (item: HTMLElement) => item.getAttribute('aria-label') ?? item.closest('label')?.firstChild?.textContent ?? item.textContent;
const find = <T extends HTMLElement = HTMLInputElement>(name: string) => [...document.querySelectorAll<HTMLElement>('button, input, textarea, select')].reverse().find(item => label(item) === name) as T;
const press = async (name: string) => { if (!find(name)) throw Error('Missing: ' + name); await act(async () => find(name).click()); };
const type = (name: string, value: string) => act(async () => {
  const field = find(name);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const open = (text: string) => act(async () => {
  const details = [...document.querySelectorAll('details')].find(item => item.querySelector('summary')!.textContent!.includes(text))!;
  details.open = true; details.dispatchEvent(new Event('toggle'));
});
const window_ = () => document.querySelector<HTMLDialogElement>('dialog.save-block'), text = () => window_()!.textContent!;
const onSaved = vi.fn(), onClose = vi.fn();
const save = (props: Partial<Parameters<typeof SaveBlock>[0]> = {}, language?: LanguagePreference) => show(<SaveBlock place={own} card={{ id: 'c1', title: 'Shop bauen' }} onSaved={onSaved} onClose={onClose} {...props} />, language);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks();
  draft = { id: 'd1', name: 'Shop', about: '', from: 'Röstwerk', game: null, studio: null, files: [file('shop/cart.js', { removed: 1, places: [{ line: 2, what: 'credential' }] }), file('shop/shop.css'), file('readme.md', { source: 'changed' }),
    file('.env', { refused: 'secret-file', size: 0 }), file('save.rbxl', { kind: 'binary', closed: true })] };
  saved = [shop, doors]; given = { blocks: saved, given: [], suggested: [] };
  api.snapshot.mockImplementation(async () => ({ columns: [{ id: 'auto', name: 'Los', position: 0, autoStart: true }, { id: 'todo', name: 'To Do', position: 1, autoStart: false }], cards: [], queue: { state: null }, columnOrderRevision: null }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; }; HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.studio = api as never;
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('saving a building block', () => {
  it('shows what would be saved and only sends what has a tick', async () => {
    await save({ about: 'Im Shop kann man Kaffee kaufen' });
    expect(api.collectBlock).toHaveBeenCalledWith({ action: 'open', place: own, cardId: 'c1', title: 'Shop bauen' });
    expect(text()).toContain('Entfernt in Zeile 2'); expect(text()).toContain('An 1 Stelle hat Branchloom'); expect(text()).toContain('.envkann Zugangsdaten enthalten'); expect(find('Mitnehmen: .env')).toBeUndefined();
    expect(text()).toContain('2 Dateien, 2 KB. Bleibt auf diesem Gerät.');
    await open('shop/cart.js');
    expect(api.blockFile).toHaveBeenCalledExactlyOnceWith({ draftId: 'd1', path: 'shop/cart.js' }); expect(window_()!.querySelector('mark')!.textContent).toBe('[removed]');
    await press('Mitnehmen: readme.md'); await press('Mitnehmen: shop/shop.css');
    await press('Baustein speichern');
    expect(api.saveBuildingBlock).toHaveBeenCalledWith({ draftId: 'd1', name: 'Shop', about: 'Im Shop kann man Kaffee kaufen', paths: ['shop/cart.js', 'readme.md'] });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('never replaces a block without asking', async () => {
    api.saveBuildingBlock.mockResolvedValueOnce({ taken: shop });
    await save(); await press('Baustein speichern');
    expect(onSaved).not.toHaveBeenCalled(); expect(text()).toContain('„Shop“ gibt es schon');
    await press('Anderen Namen nehmen');
    expect(find('Ersetzen')).toBeUndefined(); expect(document.activeElement).toBe(find('Name'));
    api.saveBuildingBlock.mockResolvedValueOnce({ taken: shop });
    await press('Baustein speichern'); await press('Ersetzen');
    expect(api.saveBuildingBlock).toHaveBeenLastCalledWith(expect.objectContaining({ replaces: 'b1' })); expect(onSaved).toHaveBeenCalledOnce();
  });

  it('hides Studio after a grant change without losing the current selection', async () => {
    let refresh!: () => void;
    const listen = vi.fn((handler: () => void) => { refresh = handler; return () => undefined; });
    window.studio = { ...api, onStudioImportsChanged: listen } as never;
    draft = { ...draft, studio: 'Garden' };
    await save();
    await type('Name', 'Shop V2');
    await press('Mitnehmen: readme.md');
    expect(find('Auswahl aus Roblox Studio holen')).toBeDefined();
    draft = { ...draft, studio: null };
    await act(async () => refresh());
    expect(find('Auswahl aus Roblox Studio holen')).toBeUndefined();
    expect(find('Name').value).toBe('Shop V2');
    expect(find('Mitnehmen: readme.md').checked).toBe(true);
    expect(api.collectBlock).toHaveBeenLastCalledWith({ action: 'refresh', draftId: 'd1' });
  });

  it('adds files and says why something did not work', async () => {
    draft = { ...draft, name: '', files: [], studio: 'Garden', inGame: true };
    await save();
    expect(text()).toContain('Diese Karte hat direkt im Spiel gearbeitet.'); expect(find<HTMLButtonElement>('Baustein speichern').disabled).toBe(true);
    api.collectBlock.mockRejectedValueOnce(Error('In Roblox Studio läuft gerade das Spiel. Beende es und versuche es noch einmal.'));
    await press('Auswahl aus Roblox Studio holen');
    expect(window_()!.querySelector('footer [role=alert]')!.textContent).toBe('In Roblox Studio läuft gerade das Spiel. Beende es und versuche es noch einmal.');
    draft = { ...draft, files: [file('Roblox/Door.luau', { source: 'game' }), file(GAME_MODEL, { source: 'game', kind: 'binary', removed: 1 })] };
    await press('Auswahl aus Roblox Studio holen');
    expect(window_()!.querySelector('footer [role=alert]')).toBeNull(); expect(text()).toContain('1 Wert geleert');
    await open(GAME_MODEL); expect(text()).toContain('ohne den Text der Skripte'); expect(api.blockFile).not.toHaveBeenCalled();
    // The person closed the file window again.
    api.collectBlock.mockResolvedValueOnce(null); await press('Dateien hinzufügen');
    expect(text()).toContain('2 Dateien');
  });

  it('forgets the selection when it closes, and asks first once something was typed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await save(); await type('Beschreibung', 'Neu');
    await press('Schließen'); expect(confirm).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); await press('Schließen'); expect(onClose).toHaveBeenCalledOnce();
    await show(null); expect(api.collectBlock).toHaveBeenLastCalledWith({ action: 'close', draftId: 'd1' });
  });

  it('refuses more than fits before it is sent', async () => {
    draft = { ...draft, files: [file('big.bin', { size: 21 * 1024 * 1024 })] };
    await save(); expect(text()).toContain('Höchstens 300 Dateien und 20 MB'); expect(find<HTMLButtonElement>('Baustein speichern').disabled).toBe(true);
  });

  it('folds many files into their folders', () => {
    const many = Array.from({ length: 14 }, (_, index) => file(`src/${index % 2 ? 'shop/deep' : 'ui'}/${index}.ts`));
    expect(fileFolders(many.slice(0, 12)).map(({ name }) => name)).toEqual([null]);
    expect(fileFolders([...many, file('src/main.ts')]).map(({ name, files }) => [name, files.length])).toEqual([['src/ui', 7], ['src/shop', 7], ['src', 1]]);
    expect(fileFolders([])).toEqual([]);
  });
});

describe('the list of building blocks', () => {
  const list = (props: Partial<Parameters<typeof BuildingBlocks>[0]> = {}) => show(<BuildingBlocks place={own} project="Pizzeria" query="" onOpenCard={onOpenCard} {...props} />);
  const onOpenCard = vi.fn();
  it('puts a card for a block into this project, into a column that starts nobody', async () => {
    await list(); await press('„Shop“ hier einbauen'); expect(host.textContent).toContain('Es entsteht eine Karte in „To Do“. Der Agent startet erst, wenn du ihn startest.');
    api.useBuildingBlock.mockRejectedValueOnce(Error('Für „Shop“ ließ sich keine Karte anlegen.'));
    await type('Was soll hier anders sein?', 'In Rot'); await press('Karte anlegen'); expect(host.querySelector('[role=alert]')!.textContent).toContain('ließ sich keine Karte anlegen');
    await press('Karte anlegen');
    const [first, second] = api.useBuildingBlock.mock.calls.map(([call]) => call as { mutationId: string });
    expect(second).toEqual(first); expect(second).toMatchObject({ projectId: 'pizza', id: 'b1', columnId: 'todo', title: '„Shop“ einbauen', description: 'Nimm meinen Baustein „Shop“ und pass ihn an dieses Projekt an.\n\nIn Rot' });
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('new-card');
  });

  it('renames and deletes, and tells the open cards', async () => {
    const changed = vi.fn(), confirm = vi.spyOn(window, 'confirm').mockReturnValue(false); window.addEventListener(BLOCKS_CHANGED, changed);
    await list(); await press('Shop'); expect(host.textContent).toContain('1 Stelle entfernt'); expect(host.textContent).toContain('2 Werte geleert'); expect(find<HTMLButtonElement>('Änderungen speichern').disabled).toBe(true);
    await type('Name', 'Laden'); await press('Änderungen speichern'); expect(api.changeBuildingBlock).toHaveBeenCalledWith({ action: 'rename', id: 'b1', name: 'Laden', about: 'Mit Warenkorb' });
    await press('Löschen'); expect(saved).toHaveLength(2); expect(confirm).toHaveBeenCalledWith('Baustein „Laden“ mit allen seinen Dateien löschen?');
    confirm.mockReturnValue(true); await press('Löschen'); expect(saved.map(({ name }) => name)).toEqual(['Türsystem']); expect(host.textContent).not.toContain('Laden'); expect(changed).toHaveBeenCalledTimes(2);
    window.removeEventListener(BLOCKS_CHANGED, changed);
  });

  it('searches, and without an open project only looks', async () => {
    await list({ query: 'tür', place: undefined }); expect(host.querySelectorAll('article')).toHaveLength(1); expect(host.textContent).toContain('4 Objekte aus Roblox Studio'); expect(find<HTMLButtonElement>('„Türsystem“ hier einbauen').disabled).toBe(true);
    await list({ query: 'xyz' }); expect(host.textContent).toBe('Kein Baustein passt dazu.');
  });

  it('stays open when the window above it closes with Escape', async () => {
    const closed = vi.fn(); vi.spyOn(window, 'confirm').mockReturnValue(true);
    await show(<ExtensionCatalog language="de" project={own} onClose={closed} />); await press('Bausteine'); expect(host.textContent).toContain('Deine Bausteine liegen nur auf diesem Gerät.');
    await press('Neuer Baustein'); await act(async () => { window_()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(window_()).toBeNull(); expect(closed).not.toHaveBeenCalled();
  });
});

describe('the line on a card', () => {
  const card = (props: Partial<Parameters<typeof CardBlocks>[0]> = {}) => show(<CardBlocks projectId="pizza" cardId="c1" title="Bestellen" description="Nimm meinen Shop" {...props} />);
  it('shows nothing to somebody without blocks', async () => { given = { blocks: [], given: [], suggested: [] }; await card(); expect(host.textContent).toBe(''); });

  it('shows what the agent gets, and takes it off again', async () => {
    given = { blocks: saved, given: [{ id: 'b1', named: true }], suggested: [] }; await card();
    expect(host.textContent).toContain('Baustein für den AgentenShop');
    given = { blocks: saved, given: [], suggested: [] }; await press('„Shop“ nicht mitgeben');
    expect(api.cardBlocks).toHaveBeenLastCalledWith({ cardId: 'c1', projectId: 'pizza', text: 'Bestellen\nNimm meinen Shop', change: { id: 'b1', on: false } });
    given = { blocks: saved, given: [{ id: 'b2', named: false }], suggested: [] }; await type('Baustein mitgeben', 'b2'); expect(api.cardBlocks).toHaveBeenLastCalledWith(expect.objectContaining({ change: { id: 'b2', on: true } })); expect(host.textContent).toContain('Türsystem');
  });

  it('only suggests on a team card, by its title and its approved text', async () => {
    given = { blocks: saved, given: [], suggested: ['b1'] };
    api.teamCardBrief.mockImplementation(async (scope: { expectedRevision: number }) => ({ memberId: 'me', workspaceId: 'team', projectId: 'pizza', cardId: 'c1', revision: scope.expectedRevision, description: 'Nimm meinen Shop' }));
    await card({ team: { workspaceId: 'team', expectedMemberId: 'me' }, description: undefined, revision: 3 });
    expect(api.cardBlocks).toHaveBeenLastCalledWith({ cardId: 'c1', projectId: 'pizza', workspaceId: 'team', text: 'Bestellen\nNimm meinen Shop' });
    expect(host.textContent).toContain('Meint die Karte deinen Baustein „Shop“?');
    given = { blocks: saved, given: [], suggested: [] }; await press('Nein'); expect(host.textContent).not.toContain('Meint die Karte');
    api.cardBlocks.mockRejectedValueOnce(Error('Mehr als fünf Bausteine gehen nicht an eine Karte.')); await type('Baustein mitgeben', 'b1'); expect(host.querySelector('[role=alert]')!.textContent).toContain('Mehr als fünf');
  });

  it('asks again when a block was saved elsewhere', async () => {
    given = { blocks: [], given: [], suggested: [] }; await card(); given = { blocks: saved, given: [], suggested: [] };
    await act(async () => { window.dispatchEvent(new CustomEvent(BLOCKS_CHANGED)); }); expect(find('Baustein mitgeben')).toBeDefined();
  });
});

it.each([['en', 'Save building block'], ['fr', 'Enregistrer le bloc'], ['zh-CN', '保存构件'], ['ru', 'Сохранить блок']] as const)('speaks %s in the window', async (language, button) => {
  await save({}, language); expect(find(button)).toBeDefined(); expect(text()).not.toMatch(/Bleibt|Dateien|Baustein/);
  expect(blockPhrases.speak(language).message(Error('Mehr als 200 Bausteine gehen nicht. Lösche zuerst einen.'))).not.toContain('Baustein');
});
