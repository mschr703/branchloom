import type { BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isAdviceProgram } from '../shared/advice';
import { listIdeas, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis } from './ideas';
import { StudioStore } from './store';
import { whiteboardSnapshot } from './whiteboard';

/** A visible, synthetic intake review. It deliberately stops before any model request. */
export async function runIdeaSelectionVisibleSmoke(window: BrowserWindow, store: StudioStore, projectPath: string): Promise<void> {
  const output = process.env.BRANCHLOOM_IDEA_SELECTION_OUTPUT;
  if (!output || !isAbsolute(output)) throw new Error('Idea selection smoke needs an absolute screenshot directory.');
  mkdirSync(output, { recursive: true });
  const project = store.createProject({ name: 'Synthetic idea planning', path: projectPath });
  if (store.workflowAgentSettings().agentId !== null) throw new Error('Idea setup smoke needs an unconfigured workflow agent.');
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
  const programs = store.snapshot(project.id).agents.filter(row => row.enabled && isAdviceProgram(row.kind))
    .map(({ id, kind }) => ({ id, kind }));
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
    const profile = await window.studio.conversationAgent({ projectId: ${JSON.stringify(project.id)}, role: 'ideas' });
    const action = (area, label) => [...area.querySelectorAll('button:enabled')]
      .find(button => button.textContent.trim() === label && button.getClientRects().length);
    if (profile.settings.agentId || profile.overrideId || profile.workflowId)
      throw new Error('Idea setup smoke needs a project without a chosen agent.');
    // The enabled first-run presets exist even on installer hosts without the programs.
    // Verify the exact state reported by the passive lookup, never run a program.
    const programs = ${JSON.stringify(programs)};
    const usable = programs.filter(({ kind }) => profile[kind + 'Status'] !== 'missing');
    // An agent that can answer stands in the field by name. Everything about the choice opens above it.
    const verifySetup = async (savedNote) => {
      const chip = await wait(() => document.querySelector('.ideas-ask .project-agent-trigger:enabled'), 'agent of the question field');
      if (chip.matches('.agent-chip') !== usable.length > 0) throw new Error('The question field names the wrong agent: ' + chip.textContent);
      chip.click();
      const area = await wait(() => document.querySelector('.project-agent-picker'), 'agent choice');
      if (!action(area, 'Agenten öffnen') || area.querySelector('[role="alert"]') || area.textContent.includes('Error invoking remote method'))
        throw new Error('Unconfigured discussion has no clear setup path.');
      if (savedNote && !area.textContent.includes('alle lokalen Projekte'))
        throw new Error('Saved-note discussion does not explain the separate workflow choice.');
      if (!usable.length) {
        if (!area.querySelector('[role="status"]')?.textContent.includes('findet weder die Codex CLI noch Claude Code auf diesem Gerät') ||
            !action(area, 'Erneut prüfen') || action(area, 'Für Ideengespräche wählen'))
          throw new Error('Missing agent programs have no installation and recheck guidance or are selectable.');
      } else {
        // One program is enough. The other one stays visible, but cannot be chosen and needs no hint.
        const picker = area.querySelector('select:enabled');
        if (area.querySelector('[role="status"]') || !(picker instanceof HTMLSelectElement) ||
          programs.some(({ id }) => [...picker.options].some(option => option.value === id && !option.disabled) !== usable.some(item => item.id === id)))
          throw new Error('Available agent programs are not the ones offered to the discussion.');
        if (!usable.some(item => item.id === picker.value) || !action(area, 'Für Ideengespräche wählen'))
          throw new Error('The offered agent cannot be confirmed.');
      }
      chip.click();
      await wait(() => !document.querySelector('.project-agent-picker'), 'closed agent choice');
    };
    // The intake opens on planning. Reach free discussion by its visible
    // disclosure and exercise a full close / reopen before testing setup.
    const talk = await wait(() => document.querySelector('.ideas-side button.brainstorm-toggle'), 'free discussion control');
    if (!(talk instanceof HTMLButtonElement) || talk.disabled || !talk.textContent.trim() || !talk.getClientRects().length)
      throw new Error('Free discussion cannot be reached from the planning screen.');
    const panel = document.getElementById(talk.getAttribute('aria-controls') || '');
    if (!panel || !panel.hidden || talk.getAttribute('aria-expanded') !== 'false')
      throw new Error('The discussion toggle does not describe the initial state.');
    talk.focus();
    // Planning with the team manager stands first. The free conversation opens on request.
    (await wait(() => document.querySelector('.ideas-conversation .brainstorm-toggle[aria-expanded="false"]'), 'free conversation')).click();
    await wait(() => talk.getAttribute('aria-expanded') === 'true' && !panel.hidden &&
      panel.querySelector('.ideas-ask textarea')?.getClientRects().length, 'free discussion is ready');
    for (const expanded of [false, true]) {
      talk.focus();
      talk.click();
      await wait(() => talk.getAttribute('aria-expanded') === String(expanded) &&
        panel.hidden === !expanded && (expanded
          ? panel.querySelector('.ideas-ask textarea')?.getClientRects().length
          : panel.getClientRects().length === 0), 'discussion can be shown and hidden');
    }
    await verifySetup(false);
    const firstNote = [...document.querySelectorAll('.ideas-note')]
      .find((item) => item.textContent?.includes('Review the first screen'));
    const continueButton = [...(firstNote?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent?.includes('Weiterdenken'));
    if (!(continueButton instanceof HTMLButtonElement)) throw new Error('Continue-thinking action is unavailable.');
    continueButton.click();
    await wait(() => document.querySelector('.ideas-open-title')?.value === 'Review the first screen',
      'discussion of the first saved note');
    await verifySetup(true);
    const question = await wait(() => document.querySelector('.ideas-open .ideas-ask textarea:enabled'), 'idea question');
    const questionSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (!(question instanceof HTMLTextAreaElement) || !questionSetter) throw new Error('Question field is unavailable.');
    questionSetter.call(question, 'How should this setup work?');
    question.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (question.value !== 'How should this setup work?' || document.querySelector('.ideas-ask button[type="submit"]')?.disabled !== !usable.length)
      throw new Error('Unconfigured discussion lost the question or can ask nobody.');
    questionSetter.call(question, '');
    question.dispatchEvent(new Event('input', { bubbles: true }));
    const first = document.querySelector('input[aria-label="Idee „Review the first screen“ für gemeinsames Gespräch auswählen"]');
    const second = document.querySelector('input[aria-label="Idee „Explain the setup path“ für gemeinsames Gespräch auswählen"]');
    if (!(first instanceof HTMLInputElement) || !(second instanceof HTMLInputElement)) throw new Error('Saved idea selection is unavailable.');
    first.click();
    await wait(() => first.checked, 'first source selected');
    second.click();
    const discussion = await wait(() => document.querySelector('.ideas-selection-discussion'), 'joint discussion');
    const review = [...discussion.querySelectorAll('button')].find((button) => button.textContent?.includes('Auswahl prüfen'));
    if (!(review instanceof HTMLButtonElement)) throw new Error('Explicit source review is unavailable.');
    review.click();
    const preview = await wait(() => document.querySelector('.ideas-selection-preview'), 'source preview');
    if (!preview.textContent?.includes('Review the first screen') || !preview.textContent.includes('Explain the setup path'))
      throw new Error('Source preview does not show both saved ideas.');
    await verifySetup(true);
    if (!discussion.querySelector('button[type="submit"]')?.disabled) throw new Error('Model action is enabled without a question.');
    return true;
  })()`);
  if (store.snapshot(project.id).cards.length || store.snapshot(project.id).sessions.length
    || listIdeas(store, project.id).some((idea) => idea.cardId || idea.acceptedPlanNodeId)
    || !listIdeas(store, project.id).some((idea) => idea.id === first.id)
    || !listIdeas(store, project.id).some((idea) => idea.id === second.id) || store.workflowAgentSettings().agentId !== null)
    throw new Error('Source preview changed the agent choice, an idea, card, plan, or agent session.');

  const originalSize = window.getSize();
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 430, 600, 'setup-short-light.png'],
      ['dark', 430, 600, 'setup-short-dark.png'],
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
        const setup = ${JSON.stringify(file)}.startsWith('setup-short-');
        const inView = document.querySelector(setup ? '.ideas-ask .project-agent-trigger' : '.ideas-selection-preview');
        if (!inView) throw new Error('Preview disappeared during resize.');
        inView.scrollIntoView({ block: 'center' });
        if (setup) inView.click();
        await new Promise((resolve) => setTimeout(resolve, 250));
        const preview = setup ? document.querySelector('.project-agent-picker') : inView;
        if (!preview) throw new Error('Agent choice does not open in a short window.');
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

  // A synthetic suggestion exercises the explicit review and stored provenance without invoking a model.
  const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
  const request = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
    title: 'Review setup and documentation together', body: 'Keep both original thoughts linked in one new draft.', category: 'idea' as const };
  const synthesis = previewIdeaSynthesis(store, request);
  if (listIdeas(store, project.id).length !== 3) throw new Error('Synthesis preview saved a note without confirmation.');
  const saved = saveIdeaSynthesis(store, { ...request, previewToken: synthesis.previewToken });
  const reopened = new StudioStore(join(projectPath, 'studio.sqlite'));
  try {
    const persisted = listIdeas(reopened, project.id).find((item) => item.id === saved.id);
    if (persisted?.synthesisSources?.map((source) => source.id).join('|') !== [first.id, second.id].join('|')
      || persisted.synthesisSources.some((source, index) => source.reviewedUpdatedAt !== [first, second][index]?.updatedAt))
      throw new Error('Source IDs or reviewed revisions did not survive a fresh SQLite store.');
  } finally { reopened.close(); }
  await new Promise<void>((resolve, reject) => {
    window.webContents.once('did-finish-load', () => resolve());
    window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    window.webContents.reload();
  });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Synthesis smoke timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector is unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'), 'intake navigation');
    nav.click();
    const note = await wait(() => [...document.querySelectorAll('.ideas-note-open')]
      .find((button) => button.textContent?.includes(${JSON.stringify(saved.title)})), 'saved synthesis');
    note.click();
    const sources = await wait(() => document.querySelector('.ideas-synthesis-sources'), 'source provenance');
    if (!sources.textContent?.includes(${JSON.stringify(first.id)}) || !sources.textContent.includes(${JSON.stringify(second.id)})
      || !sources.textContent.includes('Stand beim Entwurf')) throw new Error('Source IDs and revision state are not visible after reload.');
    const review = [...document.querySelectorAll('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'));
    if (!(review instanceof HTMLButtonElement)) throw new Error('Synthesis card review is unavailable.');
    review.click();
    const conversion = await wait(() => document.querySelector('.ideas-conversion-sources'), 'synthesis card sources');
    if (!conversion.textContent?.includes('Review the first screen') || !conversion.textContent.includes('Explain the setup path')
      || !conversion.textContent.includes('wird mit dieser Karte verarbeitet') || !conversion.textContent.includes('Texte bleiben unverändert'))
      throw new Error('Card acceptance preview did not show the reviewed synthesis sources.');
    return true;
  })()`);
  if (store.snapshot(project.id).cards.length || store.snapshot(project.id).sessions.length)
    throw new Error('Synthesis card preview created work or started an agent.');
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'synthesis-card-preview-desktop-light.png'], ['dark', 430, 760, 'synthesis-card-preview-narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        document.querySelector('.ideas-conversion-sources')?.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = document.querySelector('.ideas-conversion-sources')?.getBoundingClientRect();
        return { right: bounds?.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (!layout.right || layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Synthesis card sources overflow ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.hide(); }
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Synthesis lineage smoke timed out: ' + label);
    };
    const note = await wait(() => [...document.querySelectorAll('.ideas-note')]
      .find((item) => item.textContent?.includes(${JSON.stringify(saved.title)})), 'saved synthesis note');
    const back = document.querySelector('.ideas-conversion-preview .ideas-conversion-actions .secondary-button');
    if (!(back instanceof HTMLButtonElement)) throw new Error('Synthesis review cannot be dismissed.');
    back.click();
    const place = [...note.querySelectorAll('button')].find((button) => button.textContent?.includes('Auf Whiteboard'));
    if (!place) throw new Error('Synthesis note has no Whiteboard action.');
    place.click();
    const lineage = await wait(() => document.querySelector('.wb-idea-lineage'), 'Whiteboard source disclosure');
    const summary = lineage.querySelector('summary');
    if (!summary?.textContent?.includes('2 ausgewählte Eingangsnotizen')) throw new Error('Whiteboard source count is wrong.');
    summary.click();
    if (!lineage.open || !lineage.textContent.includes(${JSON.stringify(first.id)}) ||
      !lineage.textContent.includes(${JSON.stringify(second.id)}) ||
      !lineage.textContent.includes('Stand beim Syntheseentwurf'))
      throw new Error('Whiteboard synthesis sources are not visibly retrievable.');
    return true;
  })()`);
  const placed = whiteboardSnapshot(store, project.id).nodes.find((item) => item.sourceIdeaId === saved.id);
  if (!placed || placed.planState !== 'draft' || placed.reference?.kind !== 'idea')
    throw new Error('Placing the synthesis implicitly accepted its draft.');
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'synthesis-whiteboard-desktop-light.png'],
      ['dark', 430, 760, 'synthesis-whiteboard-narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        document.querySelector('.wb-idea-lineage')?.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = document.querySelector('.wb-idea-lineage')?.getBoundingClientRect();
        const accept = [...document.querySelectorAll('.wb-inspector button')]
          .find((button) => button.textContent?.trim() === 'In Plan übernehmen');
        if (!(accept instanceof HTMLButtonElement) || accept.disabled) throw new Error('Whiteboard plan button is unavailable.');
        const paint = () => { const style = getComputedStyle(accept); return { color: style.color,
          background: style.backgroundColor, opacity: Number(style.opacity) }; };
        const active = paint();
        accept.disabled = true;
        await new Promise((resolve) => setTimeout(resolve, 180));
        const disabled = paint();
        accept.disabled = false;
        const luminance = (value) => {
          const channels = value.replace(/[^0-9,.]/g, '').split(',').slice(0, 3).map(Number);
          return channels.map((channel) => channel / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
            .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
        };
        const contrast = (painted) => { const a = luminance(painted.color); const b = luminance(painted.background);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
        return { right: bounds?.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          activeContrast: contrast(active), disabledContrast: contrast(disabled), active, disabled };
      })()`);
      if (!layout.right || layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Whiteboard synthesis lineage overflows ${file}: ${JSON.stringify(layout)}`);
      if (layout.activeContrast < 4.5 || layout.disabledContrast < 4.5 || layout.disabled.opacity < 1)
        throw new Error(`Whiteboard plan button lacks readable ${theme} contrast: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.hide(); }
  await window.webContents.executeJavaScript(`(async () => {
    const accept = [...document.querySelectorAll('.wb-inspector button')]
      .find((button) => button.textContent?.trim() === 'In Plan übernehmen');
    if (!(accept instanceof HTMLButtonElement) || accept.disabled) throw new Error('Explicit plan acceptance is unavailable.');
    accept.click();
    for (let attempt = 0; attempt < 160; attempt++) {
      const nodes = await window.studio.whiteboard(${JSON.stringify(project.id)});
      if (nodes.nodes.find((node) => node.id === ${JSON.stringify(placed.id)})?.planState === 'accepted') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (attempt === 159) throw new Error('Accepted synthesis plan did not persist.');
    }
    const lineage = document.querySelector('.wb-idea-lineage');
    if (!lineage?.textContent?.includes(${JSON.stringify(first.id)}) || !lineage.textContent.includes(${JSON.stringify(second.id)}))
      throw new Error('Accepted synthesis plan lost its reviewed inputs.');
    return true;
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === placed.id)?.planState !== 'accepted')
    throw new Error('Explicit synthesis plan acceptance was not stored.');
  if (store.snapshot(project.id).cards.length || store.snapshot(project.id).sessions.length
    || listIdeas(store, project.id).filter((item) => item.id === first.id || item.id === second.id)
      .some((item) => item.cardId || item.acceptedPlanNodeId))
    throw new Error('Synthesis plan acceptance changed original ideas, created a card, or started an agent.');

  // Current canonical order -> visible editable preview -> explicit insert -> same task in Board and Table.
  const column = store.snapshot(project.id).columns.find((item) => !item.autoStart)!;
  const before = store.createCard({ projectId: project.id, columnId: column.id, title: 'Review setup flow' });
  const after = store.createCard({ projectId: project.id, columnId: column.id, title: 'Document setup flow' });
  // The project chat below needs an agent whose program exists. The first-run presets do not have one on every host.
  const agent = store.saveAgent({ name: 'Synthetic idea adviser', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const reviewedBoard = store.snapshot(project.id).cards.map((card) => ({ id: card.id, title: card.title,
    updatedAt: card.updatedAt, columnId: card.columnId, columnName: column.name, position: card.position }));
  const placementIdea = saveIdea(store, { projectId: project.id, title: 'Add setup checklist',
    body: 'Keep one checklist beside the setup work.', category: 'idea', turns: [],
    placementDraft: { columnId: column.id, afterCardId: before.id,
      reviewedOrder: [before.id, after.id], reviewedAnchorUpdatedAt: before.updatedAt, reviewedBoard } });
  if (placementIdea.placementDraft?.afterCardId !== before.id) throw new Error('Synthetic placement draft did not persist.');
  await new Promise<void>((resolve, reject) => {
    window.webContents.once('did-finish-load', () => resolve());
    window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    window.webContents.reload();
  });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Idea placement smoke timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable.');
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'), 'ideas navigation');
    nav.click();
    const note = await wait(() => [...document.querySelectorAll('.ideas-note-open')]
      .find((button) => button.textContent?.includes(${JSON.stringify(placementIdea.title)})), 'placement idea');
    note.click();
    const savedDraft = await wait(() => document.querySelector('.ideas-placement-draft'), 'saved placement draft');
    if (!savedDraft.textContent?.includes('Gespeicherter Platzierungsentwurf')
      || !savedDraft.textContent.includes(${JSON.stringify(before.title)}))
      throw new Error('Saved placement explanation was not restored after reload.');
    if (document.querySelector('.ideas-conversion-preview')) throw new Error('Saved placement opened a preview automatically.');
    const placement = await wait(() => document.querySelector('select[aria-label="Position der neuen Karte"]'), 'placement control');
    if (!(placement instanceof HTMLSelectElement)) throw new Error('Placement control unavailable.');
    if (placement.value !== 'end') throw new Error('Saved draft changed the board position without a click.');
    const choose = [...savedDraft.querySelectorAll('button')].find((button) => button.textContent?.includes('Position auswählen'));
    if (!(choose instanceof HTMLButtonElement)) throw new Error('Explicit saved placement selection unavailable.');
    choose.click();
    await wait(() => placement.value === ${JSON.stringify(`after:${before.id}`)}, 'selected saved predecessor');
    const review = [...document.querySelectorAll('.ideas-convert button')].find((button) => button.textContent?.includes('Übernahme prüfen'));
    if (!(review instanceof HTMLButtonElement)) throw new Error('Placement review unavailable.');
    review.click();
    const preview = await wait(() => document.querySelector('.ideas-conversion-preview'), 'placement preview');
    if (!preview.textContent?.includes(${JSON.stringify(`Nach „${before.title}“`)})
      || !preview.textContent.includes(${JSON.stringify(placementIdea.title)}))
      throw new Error('Placement preview omitted current position or idea title.');
    if ((await window.studio.snapshot(${JSON.stringify(project.id)})).cards.length !== 2)
      throw new Error('Preview created a board card before confirmation.');
    return true;
  })()`);
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'placement-desktop-light.png'],
      ['dark', 430, 760, 'placement-narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const preview = document.querySelector('.ideas-conversion-preview');
        if (!preview) throw new Error('Placement preview disappeared.');
        preview.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = preview.getBoundingClientRect();
        return { right: bounds.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Idea placement overflows ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.hide(); }
  await window.webContents.executeJavaScript(`(async () => {
    const confirm = document.querySelector('.ideas-conversion-actions .primary-button');
    if (!(confirm instanceof HTMLButtonElement) || confirm.disabled) throw new Error('Explicit placement confirmation unavailable.');
    confirm.click();
    for (let attempt = 0; attempt < 120; attempt++) {
      if ((await window.studio.ideas(${JSON.stringify(project.id)})).find((item) => item.id === ${JSON.stringify(placementIdea.id)})?.cardId) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Confirmed idea did not become a card.');
  })()`);
  const inserted = listIdeas(store, project.id).find((item) => item.id === placementIdea.id)?.cardId;
  if (!inserted || store.snapshot(project.id).cards.filter((item) => item.columnId === column.id).map((item) => item.id).join('|')
    !== [before.id, inserted, after.id].join('|') || store.snapshot(project.id).sessions.length)
    throw new Error('Explicit insertion lost board order, source identity, or started an agent.');
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Idea placement smoke timed out: ' + label);
    };
    const board = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Board');
    if (!(board instanceof HTMLButtonElement)) throw new Error('Board navigation unavailable.');
    // The persisted card can be visible through IPC before IdeasView finishes its save state.
    await wait(() => [...document.querySelectorAll('.ideas-convert button')]
      .some((button) => button.textContent?.includes('Karte öffnen')), 'settled conversion controls');
    board.click();
    await wait(() => document.getElementById(${JSON.stringify(`board-card-${inserted}`)}), 'same card on Board');
    const table = [...document.querySelectorAll('.board-layout-switch button')]
      .find((button) => button.textContent?.trim() === 'Tabelle');
    if (!(table instanceof HTMLButtonElement)) throw new Error('Table switch unavailable.');
    table.click();
    const row = await wait(() => document.querySelector('.planner-table-view tr[data-card-id=${JSON.stringify(inserted)}]'), 'same card in Table');
    const open = row.querySelector('.planner-table-task button');
    if (!(open instanceof HTMLButtonElement)) throw new Error('Task details unavailable in Table.');
    open.click();
    const source = await wait(() => [...document.querySelectorAll('.card-overview-whiteboard-link button')]
      .find((button) => button.textContent?.includes(${JSON.stringify(placementIdea.title)})), 'card source link');
    if (!(source instanceof HTMLButtonElement) || !source.closest('.card-overview')?.textContent?.includes('Ursprung im Eingang'))
      throw new Error('Exact intake source is missing from card details.');
    source.click();
    const processed = await wait(() => document.querySelector('.ideas-stage-filter button[aria-current="true"]')?.textContent?.includes('Verarbeitet')
      && document.querySelector('.ideas-note-field textarea')?.value === ${JSON.stringify(placementIdea.body)}, 'processed intake source');
    if (!processed || !document.querySelector('.ideas-note-field textarea')?.disabled)
      throw new Error('Card source did not open the preserved processed note.');
    return true;
  })()`);
  if (store.snapshot(project.id).sessions.length || store.snapshot(project.id).cards.length !== 3
    || listIdeas(store, project.id).find((idea) => idea.id === placementIdea.id)?.cardId !== inserted)
    throw new Error('Card source navigation changed the board, intake source, or agent state.');
  // The idea action appears only after setup. This smoke never submits the form.
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  await window.webContents.executeJavaScript(`(() => {
    const nav = document.querySelector('.project-chat-launcher');
    if (!(nav instanceof HTMLButtonElement)) throw new Error('ProjectChat navigation unavailable.');
    nav.click();
    return true;
  })()`);
  await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const tab = document.querySelector('.project-chat-host:not([hidden]) .project-chat-scope button:first-child');
      if (tab && tab.getAttribute('aria-current') !== 'page') tab.click();
      const notice = document.querySelector('.project-chat-idea-disclosure');
      const action = [...document.querySelectorAll('.project-chat-compose-actions button')]
        .find((button) => button.textContent?.includes('Als Idee besprechen'));
      if (notice && action && action.getClientRects().length) {
        const info = document.querySelector('.project-chat-info');
        if (info?.getAttribute('aria-expanded') === 'false') {
          info.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
          continue;
        }
        const disclosure = notice.closest('details.project-chat-disclosure');
        if (!disclosure?.open) disclosure?.querySelector('summary')?.click();
        if (!disclosure?.open || !notice.getClientRects().length)
          throw new Error('ProjectChat data disclosure cannot be opened before sending.');
        if (!notice.textContent?.includes('80 aktive Board-Karten') || !notice.textContent.includes('unvollständig')
          || !(notice.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING))
          throw new Error('Idea model-context disclosure is not visible before the action.');
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('ProjectChat idea disclosure did not load.');
  })()`);
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'idea-disclosure-desktop-light.png'],
      ['dark', 430, 760, 'idea-disclosure-narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const info = document.querySelector('.project-chat-info');
        if (info?.getAttribute('aria-expanded') === 'false') info.click();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const notice = document.querySelector('.project-chat-idea-disclosure');
        if (!notice?.getClientRects().length) throw new Error('Preflight disclosure disappeared.');
        notice.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = notice.getBoundingClientRect();
        return { right: bounds.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Idea disclosure overflows ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.hide(); }
  // A second, synthetic synthesis confirms the two still-open originals as one task.
  // The earlier Whiteboard plan acceptance left them open by design.
  const sourceRevisions = [first, second].map((original) => listIdeas(store, project.id).find((idea) => idea.id === original.id)!);
  const secondSelection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
  const secondRequest = { projectId: project.id, ideaIds: [first.id, second.id],
    selectionPreviewToken: secondSelection.previewToken, title: 'Confirm one setup task',
    body: 'A single reviewed task for the two synthetic setup notes.', category: 'idea' as const };
  const secondPreview = previewIdeaSynthesis(store, secondRequest);
  const taskSynthesis = saveIdeaSynthesis(store, { ...secondRequest, previewToken: secondPreview.previewToken });
  await new Promise<void>((resolve, reject) => {
    window.webContents.once('did-finish-load', () => resolve());
    window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    window.webContents.reload();
  });
  window.setSize(1440, 900);
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Synthesis task smoke timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setter) throw new Error('Project selector unavailable.');
    setter.call(select, ${JSON.stringify(project.id)}); select.dispatchEvent(new Event('change', { bubbles: true }));
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'), 'ideas navigation');
    nav.click();
    const note = await wait(() => [...document.querySelectorAll('.ideas-note-open')]
      .find((button) => button.textContent?.includes(${JSON.stringify(taskSynthesis.title)})), 'second synthesis');
    note.click();
    const review = await wait(() => [...document.querySelectorAll('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen')), 'task review');
    review.click();
    const sources = await wait(() => document.querySelector('.ideas-conversion-sources'), 'task source preview');
    if (!sources.textContent?.includes('Review the first screen · wird mit dieser Karte verarbeitet')
      || !sources.textContent.includes('Explain the setup path · wird mit dieser Karte verarbeitet'))
      throw new Error('Exact original processing is unclear before task acceptance.');
    if ((await window.studio.snapshot(${JSON.stringify(project.id)})).cards.length !== 3)
      throw new Error('Task preview created a card without confirmation.');
    return true;
  })()`);
  window.showInactive();
  try {
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'synthesis-process-preview-desktop-light.png'],
      ['dark', 430, 760, 'synthesis-process-preview-narrow-dark.png'],
    ] as const) {
      window.setSize(width, height);
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const sources = document.querySelector('.ideas-conversion-sources');
        if (!sources) throw new Error('Task source preview disappeared.');
        sources.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = sources.getBoundingClientRect();
        return { right: bounds.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Synthesis task preview overflows ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.setSize(1440, 900); window.hide(); }
  await window.webContents.executeJavaScript(`(async () => {
    const confirm = document.querySelector('.ideas-conversion-actions .primary-button');
    if (!(confirm instanceof HTMLButtonElement) || confirm.disabled || !confirm.textContent?.includes('Karte anlegen'))
      throw new Error('Explicit synthesis task confirmation unavailable.');
    confirm.click();
    for (let attempt = 0; attempt < 160; attempt++) {
      const ideas = await window.studio.ideas(${JSON.stringify(project.id)});
      const cardId = ideas.find((idea) => idea.id === ${JSON.stringify(taskSynthesis.id)})?.cardId;
      if (cardId && ideas.filter((idea) => [${JSON.stringify(first.id)}, ${JSON.stringify(second.id)}].includes(idea.id))
        .every((idea) => idea.cardId === cardId)) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Accepted synthesis did not process both originals into one card.');
  })()`);
  const acceptedId = listIdeas(store, project.id).find((idea) => idea.id === taskSynthesis.id)?.cardId;
  if (!acceptedId || sourceRevisions.some((original) => {
    const current = listIdeas(store, project.id).find((idea) => idea.id === original.id);
    return current?.cardId !== acceptedId || current.title !== original.title || current.body !== original.body
      || current.updatedAt !== original.updatedAt || JSON.stringify(current.turns) !== JSON.stringify(original.turns);
  }) || store.snapshot(project.id).sessions.length)
    throw new Error('Accepted synthesis changed original content, source identity, or agent state.');
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) { const item = predicate(); if (item) return item; await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Card source smoke timed out: ' + label);
    };
    await wait(() => [...document.querySelectorAll('.ideas-convert button')]
      .some((button) => button.textContent?.includes('Karte öffnen')), 'settled synthesis conversion');
    const board = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Board');
    if (!(board instanceof HTMLButtonElement)) throw new Error('Board navigation unavailable.');
    board.click();
    const kanban = await wait(() => [...document.querySelectorAll('.board-layout-switch button')]
      .find((button) => button.textContent?.trim() === 'Kanban'), 'Kanban switch');
    if (!(kanban instanceof HTMLButtonElement)) throw new Error('Kanban switch unavailable.');
    kanban.click();
    await wait(() => document.getElementById(${JSON.stringify(`board-card-${acceptedId}`)}), 'same task on Board');
    const table = [...document.querySelectorAll('.board-layout-switch button')]
      .find((button) => button.textContent?.trim() === 'Tabelle');
    if (!(table instanceof HTMLButtonElement)) throw new Error('Table switch unavailable.');
    table.click();
    const row = await wait(() => document.querySelector('.planner-table-view tr[data-card-id=${JSON.stringify(acceptedId)}]'), 'same task in Table');
    const open = row.querySelector('.planner-table-task button');
    if (!(open instanceof HTMLButtonElement)) throw new Error('Card detail unavailable.');
    open.click();
    const links = await wait(() => document.querySelectorAll('.card-overview-whiteboard-link button').length === 3
      && document.querySelectorAll('.card-overview-whiteboard-link button'), 'three exact source links');
    const original = [...links].find((button) => button.textContent?.includes(${JSON.stringify(first.title)}));
    if (!(original instanceof HTMLButtonElement)) throw new Error('First original absent from accepted task.');
    original.click();
    await wait(() => document.querySelector('.ideas-stage-filter button[aria-current="true"]')?.textContent?.includes('Verarbeitet')
      && document.querySelector('.ideas-note-field textarea')?.value === ${JSON.stringify(first.body)}, 'processed original');
    if (!document.querySelector('.ideas-note-field textarea')?.disabled)
      throw new Error('Accepted original is editable after card navigation.');
    return true;
  })()`);
  const reopenedAfterAcceptance = new StudioStore(join(projectPath, 'studio.sqlite'));
  try {
    if ([first.id, second.id, taskSynthesis.id].some((id) =>
      listIdeas(reopenedAfterAcceptance, project.id).find((idea) => idea.id === id)?.cardId !== acceptedId))
      throw new Error('Shared card identity did not survive a fresh SQLite store.');
  } finally { reopenedAfterAcceptance.close(); }
}
