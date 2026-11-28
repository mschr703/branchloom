import type { BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioStore } from './store';

/** Verify the source graph → saved run note path in an isolated synthetic profile. */
export async function runMemoryLinkSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const projectPath = join(root, 'memory-link-project');
  mkdirSync(projectPath);
  const project = store.createProject({ name: 'Memory link smoke', path: projectPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Synthetic source task', description: 'A saved run produced a local note.' });
  const agent = store.saveAgent({ name: 'Synthetic CLI', kind: 'codex', command: process.execPath,
    args: [], model: null, enabled: true });
  const created = store.createSession({ cardId: card.id, agentId: agent.id });
  store.appendOutput(created.id, 'Synthetic output for the Memory graph.');
  const session = store.finishSession(created.id, 'exited', 0);
  const note = store.saveNote({ projectId: project.id, title: 'Synthetic run note',
    body: `Branchloom · Agentenlauf\nKarte: ${card.title}\nAgent: ${agent.name}\nSitzung: ${session.id}\nStatus: exited\n\nSynthetic output for the Memory graph.`,
    tags: ['agentenlauf'], links: [] });

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const projectId = ${JSON.stringify(project.id)};
    const noteId = ${JSON.stringify(note.id)};
    const sessionId = ${JSON.stringify(session.id)};
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 180; attempt++) {
        const value = await predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Memory link UI timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Memory link smoke auswählen'), 'project choice');
    choice.click();
    const memoryNav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Memory'), 'Memory navigation');
    memoryNav.click();
    await wait(() => document.querySelector('.knowledge-map-view'), 'project source graph');
    const allButton = await wait(() => [...document.querySelectorAll('.knowledge-map-scope button')]
      .find((item) => item.textContent?.trim() === 'Gesamtbild'), 'full graph action');
    allButton.click();
    const noteNode = await wait(() => document.querySelector('.knowledge-map-canvas .react-flow__node[data-id="note:' + noteId + '"]'), 'saved run note node');
    await wait(() => document.querySelector('.knowledge-map-canvas .react-flow__edge[data-id="conversation:' + sessionId + '-note:' + noteId + '"]'), 'saved-session note edge');
    noteNode.click();
    const inspector = await wait(() => [...document.querySelectorAll('.knowledge-map-inspector button')]
      .find((item) => item.textContent?.includes('Notiz öffnen')), 'note inspector action');
    if (!document.querySelector('.knowledge-map-inspector')?.textContent?.includes('kein geprüfter Laufbericht')) {
      throw new Error('The editable-note provenance warning is missing.');
    }
    inspector.click();
    await wait(() => document.querySelector('.memory-preview h2')?.textContent === 'Synthetic run note', 'opened Memory note');
    const snapshot = await window.studio.snapshot(projectId);
    if (snapshot.notes.length !== 1 || snapshot.notes[0].id !== noteId || snapshot.sessions.length !== 1) {
      throw new Error('Read-only graph navigation changed saved project data.');
    }
    return true;
  })()`);
  if (process.env.BRANCHLOOM_MEMORY_LINK_SCREENSHOT) {
    writeFileSync(process.env.BRANCHLOOM_MEMORY_LINK_SCREENSHOT, (await window.capturePage()).toPNG());
  }
}
