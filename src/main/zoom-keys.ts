import { Menu, MenuItem } from 'electron';

/**
 * Electron waits for Plus together with Shift, as on an American keyboard. Where Plus has a key of its own nothing made the view larger again,
 * and the number pad did nothing either.
 */
export function addZoomKeys(): void {
  const menu = Menu.getApplicationMenu();
  if (!menu) return;
  menu.append(new MenuItem({ label: 'Zoom', submenu: [
    { role: 'zoomIn', accelerator: 'CommandOrControl+=' },
    { role: 'zoomIn', accelerator: 'CommandOrControl+numadd' },
    { role: 'zoomOut', accelerator: 'CommandOrControl+numsub' },
    { role: 'resetZoom', accelerator: 'CommandOrControl+num0' },
  ] }));
  Menu.setApplicationMenu(menu);
}
