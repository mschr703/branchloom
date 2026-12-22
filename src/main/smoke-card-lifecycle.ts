import type { BrowserWindow } from 'electron';
import type { StudioStore } from './store';

/** Exercise the real Board drawer and SQLite IPC with disposable cards. */
export async function runCardLifecycleVisibleSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const project = store.createProject({ name: 'Card lifecycle smoke', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const unused = store.createCard({ projectId: project.id, columnId, title: 'Unused disposable card', description: 'Check the card overview before deleting this disposable task.' });
  const used = store.createCard({ projectId: project.id, columnId, title: 'Card with retained work' });
  const session = store.createSession({ cardId: used.id, agentId: store.agents()[0]!.id });
  store.finishSession(session.id, 'exited', 0);

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = await predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Card lifecycle UI timeout: ' + label);
    };
    const projectId = ${JSON.stringify(project.id)};
    const unusedId = ${JSON.stringify(unused.id)};
    const usedId = ${JSON.stringify(used.id)};
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((button) => button.getAttribute('aria-label') === 'Card lifecycle smoke auswählen'), 'project choice');
    choice.click();
    const boardNav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Board'), 'Board navigation');
    boardNav.click();
    const unusedCard = await wait(() => document.getElementById('board-card-' + unusedId), 'unused card');
    unusedCard.click();
    const drawer = await wait(() => document.querySelector('.card-drawer'), 'card drawer');
    const overview = drawer.querySelector('[aria-label="Kartenüberblick"]');
    if (!overview || !overview.textContent?.includes('Check the card overview before deleting this disposable task.')
      || !overview.textContent?.includes('Stand') || !overview.textContent?.includes('Zuständigkeit')
      || !overview.textContent?.includes('Nächster Hinweis')
      || !(overview.compareDocumentPosition(drawer.querySelector('details.card-metadata-group')) & Node.DOCUMENT_POSITION_FOLLOWING))
      throw new Error('The card overview does not precede advanced details.');
    const metadata = drawer.querySelector('details.card-metadata-group');
    const planning = [...drawer.querySelectorAll('details.card-detail-group')]
      .find((item) => item.querySelector('summary')?.textContent?.includes('Planung, Kontext und Nachweise'));
    if (!drawer.querySelector('button.card-delete-action') || !metadata || !planning || metadata.open || planning.open)
      throw new Error('Delete action or compact card details are missing.');
    // Archiving still asks with the native confirmation. The trash has its own dialog.
    window.confirm = () => true;
    const openTrash = async (panel, effect) => {
      panel.querySelector('button.card-delete-action').click();
      return wait(() => {
        const change = document.querySelector('dialog.card-trash-change[open]');
        return change?.textContent?.includes(effect) && change;
      }, 'trash dialog with ' + effect);
    };
    const stored = async (id) => (await window.studio.snapshot(projectId)).cards.some((card) => card.id === id);
    const canceled = await openTrash(drawer, 'An der Karte hängt keine weitere Arbeit.');
    canceled.querySelector('footer .text-button').click();
    await wait(() => !document.querySelector('dialog.card-trash-change'), 'canceled trash dialog');
    if (!(await stored(unusedId)) || !document.getElementById('board-card-' + unusedId))
      throw new Error('Canceling the trash dialog changed stored work.');
    const confirmed = await openTrash(drawer, 'An der Karte hängt keine weitere Arbeit.');
    confirmed.querySelector('footer .secondary-button').click();
    await wait(async () => !(await stored(unusedId)), 'card moved to the trash');
    await wait(() => !document.getElementById('board-card-' + unusedId) && !document.querySelector('.card-drawer'), 'trashed card removed from Board');
    const usedCard = await wait(() => document.getElementById('board-card-' + usedId), 'retained card');
    usedCard.click();
    const usedDrawer = await wait(() => document.querySelector('.card-drawer'), 'retained card drawer');
    const retained = await openTrash(usedDrawer, 'Läufe und Nachweise');
    if (!retained.textContent?.includes('Alles davon bleibt erhalten'))
      throw new Error('The trash dialog does not say that linked work is preserved.');
    retained.querySelector('footer .text-button').click();
    await wait(() => !document.querySelector('dialog.card-trash-change'), 'canceled trash dialog for retained work');
    if (!(await stored(usedId))) throw new Error('Canceling removed a card with session history.');
    usedDrawer.querySelector('button.archive-action')?.click();
    await wait(async () => Boolean((await window.studio.snapshot(projectId)).cards.find((card) => card.id === usedId)?.archivedAt), 'archived card');
    await wait(() => !document.getElementById('board-card-' + usedId), 'archived card removed from active Board');
    return true;
  })()`);

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = await predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Card lifecycle reload timeout: ' + label);
    };
    const projectId = ${JSON.stringify(project.id)};
    const unusedId = ${JSON.stringify(unused.id)};
    const usedId = ${JSON.stringify(used.id)};
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((button) => button.getAttribute('aria-label') === 'Card lifecycle smoke auswählen'), 'project choice');
    choice.click();
    [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Board')?.click();
    await wait(() => document.querySelector('.board-filters select[aria-label="Archivstatus filtern"]'), 'archive filter');
    if ((await window.studio.snapshot(projectId)).cards.some((card) => card.id === unusedId))
      throw new Error('Trashed card reappeared after renderer reload.');
    const tools = document.querySelector('.board-more-tools:not(.board-team-tools)');
    tools.querySelector('summary').click();
    const trashButton = await wait(() => [...tools.querySelectorAll('button')]
      .find((button) => button.textContent?.trim().startsWith('Papierkorb') && !button.disabled), 'trash in the board menu');
    trashButton.click();
    const trash = await wait(() => document.querySelector('dialog.card-trash[open]:not(.card-trash-change)'), 'trash');
    const purge = await wait(() => trash.querySelector('button[aria-label="Endgültig löschen: Unused disposable card"]'), 'trashed card after reload');
    purge.click();
    const permanent = await wait(() => {
      const button = document.querySelector('dialog.card-trash-change[open] footer .danger-button');
      return button && !button.disabled && button;
    }, 'confirmation before deleting for good');
    permanent.click();
    await wait(() => trash.textContent?.includes('Karte endgültig gelöscht.') && trash.textContent?.includes('Der Papierkorb ist leer.'), 'empty trash');
    trash.querySelector('button[aria-label="Schließen"]').click();
    await wait(() => !document.querySelector('dialog.card-trash'), 'closed trash');
    const filter = document.querySelector('.board-filters select[aria-label="Archivstatus filtern"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(filter, 'archived');
    filter.dispatchEvent(new Event('change', { bubbles: true }));
    const archived = await wait(() => document.getElementById('board-card-' + usedId), 'archived card after reload');
    if (!archived.getAttribute('aria-label')?.includes('archiviert')) throw new Error('Archive state is not visible.');
    archived.click();
    const drawer = await wait(() => document.querySelector('.card-drawer'), 'archived card drawer');
    window.confirm = () => true;
    drawer.querySelector('.archive-controls button.secondary-button')?.click();
    await wait(async () => !(await window.studio.snapshot(projectId)).cards.find((card) => card.id === usedId)?.archivedAt, 'restored card');
    setter.call(filter, 'active');
    filter.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.getElementById('board-card-' + usedId), 'restored card in active Board');
    return true;
  })()`);
  if (store.snapshot(project.id).cards.some((card) => card.id === unused.id)
    || store.card(used.id).archivedAt) throw new Error('Stored card lifecycle differs from the visible Board result.');
}
