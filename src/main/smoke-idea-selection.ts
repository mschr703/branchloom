import type { BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { listIdeas, saveIdea } from './ideas';
import type { StudioStore } from './store';

/** A visible, synthetic intake review. It deliberately stops before any model request. */
export async function runIdeaSelectionVisibleSmoke(window: BrowserWindow, store: StudioStore, projectPath: string): Promise<void> {
  const output = process.env.BRANCHLOOM_IDEA_SELECTION_OUTPUT;
  if (!output || !isAbsolute(output)) throw new Error('Idea selection smoke needs an absolute screenshot directory.');
  mkdirSync(output, { recursive: true });
  const project = store.createProject({ name: 'Synthetic idea planning', path: projectPath });
  const first = saveIdea(store, { projectId: project.id, title: 'Review the first screen',
    body: 'Check the setup path and keep the result linked to its source.', category: 'idea', turns: [] });
  const second = saveIdea(store, { projectId: project.id, title: 'Explain the setup path',
    body: 'Write a short guide for local agent setup and review.', category: 'backlog', turns: [] });
  saveIdea(store, { projectId: project.id, title: 'Later milestone', body: 'Keep this separate.', category: 'roadmap', turns: [] });
  await new Promise<void>((resolve, reject) => {
    window.webContents.once('did-finish-load', () => resolve());
    window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    window.webContents.reload();
  });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Idea selection smoke timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector is unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'), 'intake navigation');
    nav.click();
    await wait(() => document.querySelectorAll('.ideas-note-select input').length === 3, 'three open ideas');
    const first = document.querySelector('input[aria-label="Idee „Review the first screen“ für gemeinsames Gespräch auswählen"]');
    const second = document.querySelector('input[aria-label="Idee „Explain the setup path“ für gemeinsames Gespräch auswählen"]');
    if (!(first instanceof HTMLInputElement) || !(second instanceof HTMLInputElement)) throw new Error('Saved idea selection is unavailable.');
    first.click(); second.click();
    const discussion = await wait(() => document.querySelector('.ideas-selection-discussion'), 'joint discussion');
    const review = [...discussion.querySelectorAll('button')].find((button) => button.textContent?.includes('Auswahl prüfen'));
    if (!(review instanceof HTMLButtonElement)) throw new Error('Explicit source review is unavailable.');
    review.click();
    const preview = await wait(() => document.querySelector('.ideas-selection-preview'), 'source preview');
    if (!preview.textContent?.includes('Review the first screen') || !preview.textContent.includes('Explain the setup path'))
      throw new Error('Source preview does not show both saved ideas.');
    if (!discussion.querySelector('button[type="submit"]')?.disabled) throw new Error('Model action is enabled without a question.');
    return true;
  })()`);
  if (store.snapshot(project.id).cards.length || store.snapshot(project.id).sessions.length
    || listIdeas(store, project.id).some((idea) => idea.cardId || idea.acceptedPlanNodeId)
    || !listIdeas(store, project.id).some((idea) => idea.id === first.id)
    || !listIdeas(store, project.id).some((idea) => idea.id === second.id))
    throw new Error('Source preview changed an idea, card, plan, or agent session.');

  const originalSize = window.getSize();
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'desktop-light.png'], ['light', 430, 760, 'narrow-light.png'],
      ['dark', 1440, 900, 'desktop-dark.png'], ['dark', 430, 760, 'narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (document.documentElement.dataset.theme !== wanted) throw new Error('Theme did not change.');
        const preview = document.querySelector('.ideas-selection-preview');
        if (!preview) throw new Error('Preview disappeared during resize.');
        preview.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = preview.getBoundingClientRect();
        return { right: bounds.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (layout.right > layout.width + 2 || layout.overflow > 2) throw new Error(`Idea selection overflows ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally {
    window.setSize(originalSize[0]!, originalSize[1]!);
    window.hide();
  }
  if (store.snapshot(project.id).cards.length || store.snapshot(project.id).sessions.length)
    throw new Error('Review capture created a card or started an agent.');
}
