// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { LocalPlanBackups } from '../../src/renderer/components/LocalPlanBackups';
import { accountText } from '../../src/renderer/components/account-language';
import { backupText } from '../../src/renderer/components/local-backup-language';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const rows = ['one', 'two'].map(projectId => ({ projectId, name: 'Release map', path: '/local/' + projectId,
  workspaceId: 'ws-' + projectId, remoteId: 'shared-' + projectId, expectedMemberId: 'owner', transferredAt: '2026-01-02T03:04:05Z' }));
const ideas = (projectId: string) => [{ projectId, id: 'idea', title: 'Saved idea ' + projectId,
  body: 'Line 1\nLine 2', turns: [{ role: 'user', text: 'Original request' }, { role: 'assistant', text: 'Initial advice' }] }];
const card = { projectId: 'one', x: -40, y: 120, width: 180, height: 100, sectionId: 'section', description: 'Original sketch' };
const board = {
  nodes: [
    { ...card, id: 'list', title: 'Checklist', contentKind: 'checklist',
      checklistItems: [{ id: 'first', text: 'Measure frame', done: true }, { id: 'second', text: 'Compare', done: false }],
      materialUrl: 'https://link.example/test', reference: { kind: 'file', path: 'src/unused.ts' } },
    { ...card, id: 'drawing', x: 260, title: 'Stored image', contentKind: 'image' },
  ],
  edges: [{ projectId: 'one', id: 'e', sourceId: 'list', targetId: 'drawing', label: 'Compare image', endMarker: 'arrow', lineStyle: 'solid' }],
  sections: [{ projectId: 'one', id: 'section', title: 'Layout', x: -100, y: 60, width: 600, height: 260 }],
};
const lines = [{ projectId: 'one', id: 'line', x1: -90, y1: 275, x2: 410, y2: 300, label: 'Baseline', lineStyle: 'dashed', endMarker: 'none' }];
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==';

function setup(lang: LanguagePreference = 'de') {
  const local = {
    transferredProjects: vi.fn().mockResolvedValue(rows),
    ideas: vi.fn(async (id: string) => ideas(id)),
    whiteboard: vi.fn().mockResolvedValue(board), whiteboardFreeLines: vi.fn().mockResolvedValue(lines),
    whiteboardImage: vi.fn().mockResolvedValue(png), exportProjectPackage: vi.fn().mockResolvedValue(true),
    openWhiteboardMaterialUrl: vi.fn(), teamWhiteboard: vi.fn(), updateWhiteboardNode: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', local);
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const render = () => act(async () => root.render(<UiLanguageContext.Provider value={lang}>
    <LocalPlanBackups />
  </UiLanguageContext.Provider>));
  const click = (element: HTMLElement) => act(async () => { element.click(); });
  const button = (label: string, index = 0) => [...host.querySelectorAll('button')]
    .filter(button => button.textContent?.trim() === label)[index]!;
  const open = async () => { await render(); await click(host.querySelector('summary')!); };
  onTestFinished(async () => {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
    expect(network).not.toHaveBeenCalled();
    expect(local.openWhiteboardMaterialUrl).not.toHaveBeenCalled();
    expect(local.teamWhiteboard).not.toHaveBeenCalled();
    expect(local.updateWhiteboardNode).not.toHaveBeenCalled();
  });
  return { local, host, render, click, open, button, t: accountText(lang), b: backupText(lang) };
}

it.each(LANGUAGE_OPTIONS)('explains export limits and opens the original project only on request in $value', async ({ value }) => {
  const { local, host, open, button, click, t, b } = setup(value);
  await open();
  expect(host.querySelector('.backup-scope')?.textContent).toBe(b('package'));
  expect(host.textContent).toContain('/local/two');
  expect(local.ideas).not.toHaveBeenCalled();
  expect(local.whiteboard).not.toHaveBeenCalled();
  await click(button(t('ideas'), 1));
  expect(local.ideas).toHaveBeenCalledExactlyOnceWith('two');
  expect(button(t('ideas'), 1).getAttribute('aria-expanded')).toBe('true');
  expect(host.textContent).toContain('Saved idea two');
  expect(host.textContent).toContain('Line 1\nLine 2');
  expect(host.textContent).toContain('Initial advice');
  expect(host.textContent).toContain(b('read'));
  expect(local.exportProjectPackage).not.toHaveBeenCalled();
  await click(button(t('export'), 1));
  expect(local.exportProjectPackage).toHaveBeenCalledExactlyOnceWith('two');
  expect(host.querySelectorAll('.backup-project')[1]?.textContent).toContain(t('saved'));
  expect(host.querySelector('.backup-project')?.textContent).not.toContain(t('saved'));
});

it('shows every sub-board on its own, with the way to it', async () => {
  const { local, host, click, open, button } = setup();
  const box = { ...card, sectionId: null, description: '' };
  local.whiteboard.mockResolvedValueOnce({ edges: [], sections: [], nodes: [
    { ...box, id: 'machine', title: 'Machine', subBoard: true }, { ...box, id: 'coin', title: 'Coin slot', boardId: 'tech' },
    { ...box, id: 'tech', title: 'Tech', subBoard: true, boardId: 'machine' }, { ...box, id: 'town', title: 'Town' } ] });
  local.whiteboardFreeLines.mockResolvedValueOnce([{ ...lines[0], boardId: 'machine' }]);
  await open();
  await click(button('Whiteboard'));
  const levels = [...host.querySelectorAll('.backup-reader h4, .backup-reader article strong')].map(item => item.textContent);
  expect(levels).toEqual(['1. Machine', '2. Town', 'Machine', '1. Tech', 'Freie Linien', 'Machine / Tech', '1. Coin slot']);
  // Boxes of different levels share coordinates. Drawn together they would cover each other.
  expect([...host.querySelectorAll('.backup-map')].map(map => map.querySelectorAll('g').length)).toEqual([2, 1, 1]);
});

it('shows the saved drawing, connections, local PNG and inert references without editing anything', async () => {
  const { local, host, click, open, button, b } = setup();
  await open();
  await click(button('Whiteboard'));
  expect(local.whiteboard).toHaveBeenCalledExactlyOnceWith('one');
  expect(local.whiteboardFreeLines).toHaveBeenCalledExactlyOnceWith('one');
  expect(local.ideas).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Original sketch');
  expect(host.textContent).toContain('Layout');
  expect(host.textContent).toContain('Baseline');
  expect(host.textContent).toContain('1 → 2 · Compare image');
  expect(host.querySelector('.backup-map line[stroke-dasharray]')?.getAttribute('x1')).toBe('-90');
  expect(host.querySelector('.backup-map line[marker-end]')).toBeTruthy();
  expect(host.querySelector('.backup-map rect')?.getAttribute('width')).toBe('600');
  expect([...host.querySelectorAll<HTMLInputElement>('input')].map(el => [el.checked, el.disabled]))
    .toEqual([[true, true], [false, true]]);
  expect(host.textContent).toContain('https://link.example/test');
  expect(host.textContent).toContain('src/unused.ts');
  expect(host.querySelector('a, img, iframe, script')).toBeNull();
  expect(local.whiteboardImage).not.toHaveBeenCalled();
  await click(button(b('image')));
  expect(local.whiteboardImage).toHaveBeenCalledExactlyOnceWith({ projectId: 'one', nodeId: 'drawing' });
  expect(host.querySelector('img')?.getAttribute('src')).toBe(png);
  await click(button(b('hide')));
  expect(host.querySelector('img')).toBeNull();
  expect(local.exportProjectPackage).not.toHaveBeenCalled();
});

it('does not render a remote image supplied instead of the local PNG', async () => {
  const { local, host, click, open, button, b } = setup();
  local.whiteboardImage.mockResolvedValueOnce('https://image.example/test.png');
  await open();
  await click(button('Whiteboard'));
  await click(button(b('image')));
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(b('failed'));
});

it('ignores a late result for another backup with the same project name', async () => {
  const { local, host, open, button, click, t } = setup();
  let resolve!: (value: ReturnType<typeof ideas>) => void;
  local.ideas.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await open();
  await click(button(t('ideas')));
  expect(host.textContent).toContain(t('checking'));
  await click(button(t('ideas'), 1));
  await act(async () => resolve(ideas('one')));
  expect(host.textContent).toContain('Saved idea two');
  expect(host.textContent).not.toContain('Saved idea one');
  await click(button(t('ideas'), 1));
  expect(host.querySelector('.backup-reader')).toBeNull();
});

it('rejects a project mismatch, retries locally, and keeps missing data distinct from an empty backup', async () => {
  const { local, host, open, click, button, t, b } = setup();
  local.whiteboardFreeLines.mockResolvedValueOnce([{ ...lines[0], projectId: 'unrelated', label: 'Foreign content' }]);
  local.ideas.mockResolvedValueOnce([]);
  await open();
  await click(button('Whiteboard'));
  expect(host.textContent).not.toContain('Foreign content');
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(b('failed'));
  await click(button(teamAccessText.de.retry));
  expect(host.textContent).toContain('Baseline');
  await click(button(t('ideas')));
  expect(host.querySelector('.backup-map')).toBeNull();
  expect(host.textContent).toContain(b('empty'));
});

it('can retry loading the directory and leaves no success notice on a cancelled export', async () => {
  const { local, host, render, click, button, t } = setup();
  local.transferredProjects.mockRejectedValueOnce(Error('Internal details'));
  local.exportProjectPackage.mockResolvedValueOnce(false);
  await render();
  expect(host.textContent).not.toContain('Internal details');
  await click(button(teamAccessText.de.retry));
  await click(host.querySelector('summary')!);
  await click(button(t('export')));
  expect(local.exportProjectPackage).toHaveBeenCalledExactlyOnceWith('one');
  expect(host.textContent).not.toContain(t('saved'));
});
