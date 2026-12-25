import { expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ menu: undefined as unknown }));
vi.mock('electron', () => ({
  Menu: { getApplicationMenu: () => electron.menu ?? null, setApplicationMenu: (menu: unknown) => { electron.menu = menu; } },
  MenuItem: class { constructor(readonly options: { submenu: { role: string; accelerator: string }[] }) {} },
}));
import { addZoomKeys } from '../../src/main/zoom-keys';

it('makes the view larger with Plus on its own key and with the number pad, beside the keys that were there', () => {
  const items: { options: { submenu: { role: string; accelerator: string }[] } }[] = [];
  electron.menu = { items, append: (item: typeof items[number]) => { items.push(item); } };
  addZoomKeys();
  const keys = Object.fromEntries(items.flatMap(item => item.options.submenu.map(({ accelerator, role }) => [accelerator, role])));
  // Electron only knows Plus together with Shift. The key without Shift goes by the name of the American keyboard.
  expect(keys).toEqual({ 'CommandOrControl+=': 'zoomIn', 'CommandOrControl+numadd': 'zoomIn', 'CommandOrControl+numsub': 'zoomOut', 'CommandOrControl+num0': 'resetZoom' });
  expect(electron.menu).toMatchObject({ items });
});

it('leaves an app without a menu alone', () => {
  electron.menu = undefined;
  addZoomKeys();
  expect(electron.menu).toBeUndefined();
});
