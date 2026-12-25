// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardStyle } from '../../src/renderer/components/CardStyle';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';
import { ProjectStyle } from '../../src/renderer/components/ProjectStyle';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { mainColours } from '../../src/renderer/style-pictures';
import { useTeamProjectNews } from '../../src/renderer/team-project-news';
import { checkedStyleCard, emptyStyle, type ProjectStyleView, type StyleCall, type StyleCard, type StyleDesk } from '../../src/shared/project-style';

vi.mock('../../src/renderer/style-pictures', async original => ({ ...await original<typeof import('../../src/renderer/style-pictures')>(),
  readStylePicture: vi.fn(async (file: File) => { if (!file.type.startsWith('image/')) throw new Error('Das ist keine Bilddatei. Kopiere das Bild und füge es hier mit Strg+V ein.'); return { bytes: new Uint8Array([file.name.length]), colours: ['#e8b04a', '#2f6f73'] }; }) }));

vi.mock('../../src/renderer/team-project-news', async original => { const real = await original<typeof import('../../src/renderer/team-project-news')>(); return { ...real, useTeamProjectNews: vi.fn(real.useTeamProjectNews) }; });

const harbour: StyleCard = { summary: 'Warmer Spielzeughafen', colours: [{ hex: '#e8b04a', name: 'Laternen' }, { hex: '#2f6f73', name: 'Wasser' }], shapes: 'Runde Kanten', detail: 'Große Flächen', avoid: 'Rost', examples: [{ name: 'Inselwelt', like: 'das Licht' }] };
let node: HTMLElement, root: ReturnType<typeof createRoot>, calls: StyleCall[], view: ProjectStyleView, desk: StyleDesk, refuse: string | undefined;
/** Stands in for the main process, with the same steps. */
const projectStyle = vi.fn(async (call: StyleCall): Promise<ProjectStyleView> => {
  calls.push(call);
  if (refuse && call.action !== 'read') { const reason = refuse; refuse = undefined; throw new Error(reason); }
  if (call.action === 'save') desk.card = checkedStyleCard(call.card);
  if (call.action === 'addPicture') desk.pictures.push({ id: 'p' + (desk.pictures.length + 1), width: 4, height: 3, colours: call.colours });
  if (call.action === 'removePicture') desk.pictures = desk.pictures.filter(({ id }) => id !== call.pictureId);
  if (call.action === 'propose') desk.asking = true;
  if (call.action === 'cancel') desk.asking = false;
  if (call.action === 'undo') { desk.card = before!; desk.undo = false; }
  if (call.action === 'use') { view = { ...view, revision: view.revision + 1, approved: { ...call.card, revision: view.revision + 1 } }; delete view.waiting; desk.card = checkedStyleCard(call.card); }
  if (call.action === 'stop') view = { ...view, revision: view.revision + 1, approved: null };
  return structuredClone({ ...view, desk: view.desk && desk });
});
let before: StyleCard | undefined;

beforeEach(() => {
  calls = []; refuse = undefined; before = undefined;
  desk = { card: emptyStyle(), pictures: [], asking: false, unknown: [], undo: false };
  view = { projectId: 'p', workspaceId: null, revision: 0, approved: null, paused: false, desk };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { projectStyle, stylePicture: async () => new Uint8Array([1]), agents: async () => [{ id: 'a', kind: 'codex', enabled: true, name: 'Nora' }],
    conversationAgent: async () => ({ settings: { agentId: 'a' }, overrideId: 'a', workflowId: null }) });
  URL.createObjectURL = () => 'blob:picture'; URL.revokeObjectURL = () => {};
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = (open: boolean, props = {}) => act(async () => { root.render(<ProjectStyle scope={{ projectId: 'p' }} open={open} onOpen={onOpen} onClose={onClose} {...props} />); });
const onOpen = vi.fn(), onClose = vi.fn();
const button = (name: string) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const field = (name: string) => node.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${name}"]`) ?? [...node.querySelectorAll('label')].find(item => item.textContent?.startsWith(name))!.querySelector<HTMLInputElement>('input,textarea')!;
const type = (name: string, value: string) => act(async () => {
  const input = field(name);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (name: string) => act(async () => { button(name).click(); });
const asked = (action: StyleCall['action']) => calls.filter(call => call.action === action);
const hand = (kind: 'drop' | 'paste', target: EventTarget, files: File[]) => act(async () => {
  const event = new Event(kind, { bubbles: true, cancelable: true });
  Object.assign(event, { [kind === 'drop' ? 'dataTransfer' : 'clipboardData']: { files, types: files.length ? ['Files'] : ['text/uri-list'], items: [] } });
  target.dispatchEvent(event);
});
/** Lets the short pauses of the window pass until this is true. */
const settles = async (check: () => void) => {
  for (let left = 1_000; ; left--) {
    await act(async () => { await new Promise(done => setTimeout(done, 25)); });
    try { check(); return; } catch (reason) { if (!left) throw reason; }
  }
};
const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' });

it('finds the main colours of a picture without repeating itself', () => {
  const pixels = (...groups: [number, number[]][]) => new Uint8ClampedArray(groups.flatMap(([count, colour]) => Array.from({ length: count }, () => colour).flat()));
  expect(mainColours(pixels([60, [232, 176, 74, 255]], [30, [47, 111, 115, 255]], [10, [236, 180, 70, 255]], [50, [0, 0, 0, 0]]), 5)).toEqual([expect.stringMatching(/^#e[89a]b[01]4[89a]$/), '#2f6f73']);
  expect(mainColours(new Uint8ClampedArray(), 5)).toEqual([]);
});

it('invites whoever decides and leaves everybody else alone until there is a style', async () => {
  await show(false);
  expect(node.textContent).toContain('Zieh Bilder hierher oder nenne ein Vorbild');
  await press('Stil fürs Projekt · Zieh Bilder hierher oder nenne ein Vorbild');
  expect(onOpen).toHaveBeenCalledOnce();
  await act(async () => { root.unmount(); }); root = createRoot(node);
  view = { ...view, desk: null };
  await show(false);
  expect(node.innerHTML).toBe('');
  await act(async () => { root.unmount(); }); root = createRoot(node);
  view = { ...view, approved: { ...harbour, revision: 1 }, revision: 1 };
  await show(false);
  expect(node.textContent).toContain('Warmer Spielzeughafen');
  expect(node.querySelectorAll('.style-swatches i')).toHaveLength(2);
  await show(true);
  expect(node.querySelectorAll('input, textarea')).toHaveLength(0);
  expect(node.textContent).toContain('Runde Kanten');
  expect(button('Für das Projekt verwenden')).toBeUndefined();
  // Pictures of somebody who only reads go nowhere.
  await hand('drop', node.querySelector('.project-style')!, [png()]);
  await hand('paste', document, [png()]);
  expect(asked('addPicture')).toEqual([]);
});

it('shows a style that was chosen elsewhere in the team, without touching what is being written', async () => {
  view = { ...view, workspaceId: 'w' };
  await show(true, { scope: { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'o' } } });
  await type('Kurz gesagt', 'Mein Hafen');
  const [workspaceId, projectId, news, active] = vi.mocked(useTeamProjectNews).mock.lastCall!;
  expect([workspaceId, projectId, active]).toEqual(['w', 'p', true]);
  view = { ...view, approved: { ...harbour, revision: 1 }, revision: 1 };
  desk.card = harbour;
  await act(async () => { news(); });
  expect(node.textContent).toContain('Noch nicht übernommen');
  expect(field('Kurz gesagt').value).toBe('Mein Hafen');
});

it('takes pictures by dropping, pasting and choosing, and offers their colours', async () => {
  await show(false);
  await hand('drop', node.querySelector('.project-style-strip')!, [png('harbour.png')]);
  expect(onOpen).toHaveBeenCalled();
  await show(true);
  expect(asked('addPicture')).toEqual([{ projectId: 'p', action: 'addPicture', bytes: new Uint8Array([11]), colours: ['#e8b04a', '#2f6f73'] }]);
  await hand('paste', document, [png(), png('bb.png')]);
  expect(node.querySelectorAll('.style-picture')).toHaveLength(3);
  // A click on a colour of a picture takes it over into the card.
  await press('Farbe #2f6f73 aus Bild 1 übernehmen');
  expect(node.querySelectorAll('.style-colour input[type="color"]')).toHaveLength(1);
  await settles(() => expect(asked('save').at(-1)).toMatchObject({ card: { colours: [{ hex: '#2f6f73', name: '' }] } }));
  await press('Bild 1 entfernen');
  expect(node.querySelectorAll('.style-picture')).toHaveLength(2);
  await hand('drop', node.querySelector('.project-style')!, []);
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Das ist keine Bilddatei. Kopiere das Bild und füge es hier mit Strg+V ein.');
});

it('keeps what the person writes, also when they leave right away', async () => {
  await show(true);
  await type('Vorbild 1', 'Inselwelt');
  await type('Was gefällt dir daran? 1', 'das Licht');
  await type('Kurz gesagt', 'Hafen');
  await settles(() => expect(asked('save').at(-1)).toMatchObject({ card: { summary: 'Hafen', examples: [{ name: 'Inselwelt', like: 'das Licht' }] } }));
  const saved = asked('save').length;
  // A space at the end is on its way to the next word.
  await type('Kurz gesagt', 'Hafen ');
  await settles(() => expect(asked('save').length).toBe(saved + 1));
  await act(async () => {});
  expect(field('Kurz gesagt').value).toBe('Hafen ');
  await type('Formen', 'Rund');
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await act(async () => {});
  expect(asked('save')).toHaveLength(saved + 2);
  expect(desk.card).toMatchObject({ shapes: 'Rund', summary: 'Hafen' });
  await show(true);
  await type('Details', 'Wenig');
  // The window closes or loads again.
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  expect(desk.card).toMatchObject({ detail: 'Wenig', shapes: 'Rund' });
});

it('lets the design agent write the card, shows what it did not know and goes back', async () => {
  desk.pictures.push({ id: 'p1', width: 4, height: 3, colours: ['#e8b04a'] });
  await show(true);
  await type('Vorbild 1', 'Kantenland');
  before = { ...emptyStyle(), examples: [{ name: 'Kantenland', like: '' }] };
  await press('Stilkarte vorschlagen');
  // What was just written goes first.
  expect(calls.slice(-2).map(call => call.action)).toEqual(['save', 'propose']);
  expect(calls.at(-1)).toEqual({ projectId: 'p', action: 'propose', language: 'de' });
  expect(node.textContent).toContain('Der Design-Agent schreibt die Stilkarte.');
  expect(field('Kurz gesagt').disabled).toBe(true);
  desk = { ...desk, card: { ...harbour, examples: before.examples }, asking: false, undo: true, unknown: ['Kantenland'], usage: { name: 'Nora', kind: 'codex', role: 'design' } };
  await settles(() => expect(field('Kurz gesagt').value).toBe('Warmer Spielzeughafen'));
  expect(node.textContent).toContain('„Kantenland“ kennt der Design-Agent nicht.');
  expect(node.textContent).toContain('Vorschlag von Nora');
  expect(asked('use')).toEqual([]);
  await press('Vorschlag zurücknehmen');
  expect(field('Kurz gesagt').value).toBe('');
});

it('saves the offered agent with the first question', async () => {
  desk.card = harbour;
  const saveConversationAgent = vi.fn(async () => { calls.push('agent' as never); return { settings: { agentId: 'a' }, overrideId: 'a', workflowId: null }; });
  Object.assign(window.studio, { saveConversationAgent, conversationAgent: async () => ({ settings: { agentId: null }, overrideId: null, workflowId: null }),
    agents: async () => [{ id: 'a', kind: 'codex', enabled: true, name: 'Nora', command: 'nora', args: [], model: null, role: 'planning' }] });
  await show(true);
  expect(saveConversationAgent).not.toHaveBeenCalled();
  await press('Neu vorschlagen');
  expect(saveConversationAgent).toHaveBeenCalledWith({ scope: { projectId: 'p', role: 'design' }, agentId: 'a' });
  expect(calls.slice(-2)).toEqual(['agent', expect.objectContaining({ action: 'propose' })]);
});

it('can call the agent off, and says why nothing came', async () => {
  desk.card = harbour; desk.asking = true;
  await show(true);
  await press('Abbrechen');
  expect(field('Kurz gesagt').disabled).toBe(false);
  desk.failure = 'Der Design-Agent hat keine brauchbare Stilkarte geliefert.';
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await show(true);
  expect(node.querySelector('[role="alert"]')!.textContent).toContain('Der Design-Agent hat keine brauchbare Stilkarte geliefert.');
});

it('puts exactly the shown card to use and can stop it again', async () => {
  desk.card = harbour;
  await show(true);
  await type('Passt nicht', 'Neon');
  await press('Für das Projekt verwenden');
  expect(asked('use')).toEqual([{ projectId: 'p', action: 'use', expectedRevision: 0, card: { ...harbour, avoid: 'Neon' } }]);
  expect(node.textContent).toContain('Gilt für das Projekt');
  expect(button('Für das Projekt verwenden')).toBeUndefined();
  await type('Passt nicht', 'Rost');
  expect(node.textContent).toContain('Noch nicht übernommen');
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await press('Änderungen verwerfen');
  expect(field('Passt nicht').value).toBe('Rost');
  await press('Änderungen verwerfen');
  expect(field('Passt nicht').value).toBe('Neon');
  await press('Nicht mehr verwenden');
  expect(asked('stop')).toEqual([{ projectId: 'p', action: 'stop', expectedRevision: 1 }]);
  expect(field('Passt nicht').value).toBe('Neon');
  expect(node.textContent).not.toContain('Gilt für das Projekt');
});

it('reads the project again after somebody else was faster', async () => {
  desk.card = harbour;
  await show(true);
  view = { ...view, revision: 4 };
  refuse = 'Der Stil wurde gerade woanders geändert. Prüfe deine Karte und verwende sie noch einmal.';
  await press('Für das Projekt verwenden');
  expect(node.querySelector('[role="alert"]')!.textContent).toContain(refuse ?? 'woanders geändert');
  await press('Für das Projekt verwenden');
  expect(asked('use').at(-1)).toMatchObject({ expectedRevision: 4 });
  expect(node.querySelector('[role="alert"]')).toBeNull();
});

it('says what a team server without styles and a project in a new team need', async () => {
  desk.card = harbour; view.unsupported = true;
  await show(true);
  expect(button('Für das Projekt verwenden').disabled).toBe(true);
  expect(node.textContent).toContain('Der Teamserver kennt den Stil noch nicht.');
  await act(async () => { root.unmount(); }); root = createRoot(node);
  delete view.unsupported; view.waiting = true;
  await show(true);
  expect(node.textContent).toContain('Das Projekt ist jetzt in einem Team.');
  expect(button('Für das Projekt verwenden').disabled).toBe(false);
});

it('stands at the top of the Design tab, here and in a team, and gives way to the work below', async () => {
  const design = { projectId: 'p', workspaceId: 'w', history: [], draft: { text: '', requestScreenshot: false }, approved: null, revision: 0 };
  const shared = vi.fn(async (_: StyleCall & { team?: object }) => structuredClone({ ...view, desk }));
  Object.assign(window.studio, { projectStyle: shared, onDesignSelection: () => () => {}, designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false, themePreview: null }), designInspectionSetBounds: async () => {}, designGuide: async () => ({ ...design, workspaceId: null }),
    teamDesignGuide: async () => ({ projectId: 'p', workspaceId: 'w', memberId: 'o', projectName: 'Beispielprojekt', approved: null, ownerGuide: design }), teamWorkspace: async () => ({ member: { id: 'o' }, projects: [{ id: 'p' }] }),
    listProjectWireframes: async () => ({ items: [], moreAvailable: false }), listProjectQaCaptures: async () => ({ items: [], moreAvailable: false }), designSelections: async () => [],
    startTeamBoardWatch: async () => {}, stopTeamBoardWatch: async () => {}, onTeamBoardEvent: () => () => {} });
  const studio = window.studio as unknown as Record<string, unknown>;
  // Everything else in the tab is not part of this.
  vi.stubGlobal('studio', new Proxy(studio, { get: (own, name) => name in own ? own[name as string] : async () => { throw new Error('Not here'); } }));
  const views = [<DesignInspectionView projectId="p" active cards={[]} startChat columns={[]} queueState={{} as never} onOpenCard={() => {}} onCreated={() => {}} />, <SharedDesignView workspaceId="w" projectId="p" />];
  for (const [index, element] of views.entries()) {
    await act(async () => { root.render(element); });
    const tab = node.querySelector<HTMLElement>('[data-mode]')!;
    await settles(() => expect(tab.querySelector('nav + .project-style-strip')).not.toBeNull());
    expect(shared.mock.lastCall![0].team).toEqual(index ? { workspaceId: 'w', expectedMemberId: 'o' } : undefined);
    expect(tab.dataset.mode).toBe('chat');
    await act(async () => { tab.querySelector<HTMLButtonElement>('.project-style-strip')!.click(); });
    expect(tab.dataset.mode).toBe('style');
    expect(tab.querySelector('nav [aria-pressed="true"]')).toBeNull();
    expect(tab.querySelector('.design-guide')!.closest('[hidden]')).not.toBeNull();
    expect(document.activeElement).toBe(tab.querySelector('.project-style'));
    await press('Schließen');
    expect(tab.dataset.mode).toBe('chat');
    expect(document.activeElement).toBe(tab.querySelector('.project-style-strip'));
    await act(async () => { root.unmount(); }); root = createRoot(node);
  }
});

it('shows a small line at a card, only when there is a style, and switches it there', async () => {
  let on = true, style: object | null = null;
  const cardStyle = vi.fn(async (call: { on?: boolean }) => { if (call.on !== undefined) on = call.on; return { style, on }; });
  vi.stubGlobal('studio', { cardStyle });
  const card = (props = {}) => act(async () => { root.render(<CardStyle key={JSON.stringify(props)} projectId="p" cardId="c" mayChange {...props} />); });
  await card();
  expect(node.innerHTML).toBe('');
  style = { ...harbour, revision: 1 };
  await card({ team: { workspaceId: 'w', expectedMemberId: 'm' } });
  expect(cardStyle).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c', team: { workspaceId: 'w', expectedMemberId: 'm' } });
  expect(node.textContent).toContain('Warmer Spielzeughafen');
  const toggle = node.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  await act(async () => { toggle.click(); });
  expect(cardStyle.mock.lastCall![0]).toMatchObject({ cardId: 'c', on: false });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  cardStyle.mockRejectedValueOnce(new Error('Card not found'));
  await act(async () => { toggle.click(); });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(node.querySelector('[role="alert"]')).not.toBeNull();
  await card({ mayChange: false });
  expect(node.querySelector('[role="switch"]')).toBeNull();
  expect(node.textContent).toContain('Für diese Karte aus');
});
