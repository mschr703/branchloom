import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { app, safeStorage, type BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import { TeamConnectionStore } from './team-connection-store';
import { TeamSecretStorage } from './team-secret-storage';
import { TeamJoinAttemptStore } from './team-join-attempt';
import { TeamRemoteClient } from './team-remote-client';
import { TeamProjectMessageOutboxStore } from './team-project-message-outbox';
import type { TeamLocalService } from './team-local-service';
import { exerciseTeamSubBoard } from './smoke-team-levels';
import { runTeamMemberIntegrationVisibleSmoke } from './smoke-team-member-integration';
import { runTeamMemberWorker, type TeamMemberRunRemote } from './team-member-worker';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../shared/team-whiteboard-ai';
import { memberColor } from '../shared/team-member-color';
import { readTeamInviteCode } from '../shared/team-invite-code';

const Y = require('yjs') as typeof import('yjs', { with: { 'resolution-mode': 'require' } });

/** Exercise project navigation with the same modal chat used by the Team page and the top bar. */
function selectTeamArea(area: 'members' | 'cards' | 'reviews' | 'manager' | 'whiteboard' | 'discussion' | 'calendar'): string {
  const view = { cards: 'Board', reviews: 'Entscheidungen', calendar: 'Kalender', whiteboard: 'Whiteboard',
    manager: 'Team', members: 'Team', discussion: 'Team' }[area];
  return `await (async () => {
    const chat = 'dialog.project-chat-layer[open]';
    document.querySelector(chat + ' .project-chat-close')?.click();
    for (let attempt = 0; document.querySelector(chat); attempt++) {
      if (attempt === 100) throw new Error('Cannot leave the project conversation.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const close = document.querySelector('.card-drawer button[aria-label="Karte schließen"]');
    if (close?.checkVisibility()) close.click();
    let openingChat = false;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (openingChat) {
        if (document.querySelector(chat + ' .team-project-discussion')?.checkVisibility()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      const entry = [...document.querySelectorAll('nav.side-nav button')].find((item) =>
        item.querySelector('.nav-label')?.textContent?.trim() === '${view}' && item.checkVisibility());
      if (entry && !document.querySelector('.card-drawer')) {
        if (entry.getAttribute('aria-current') !== 'page') entry.click();
        else if ('${view}' !== 'Team') return;
        else {
          const tab = document.querySelector('.team-work-area-switch button[data-area="${area}"]');
          if (tab?.checkVisibility()) {
            openingChat = '${area}' === 'discussion';
            if (tab.getAttribute('aria-current') === 'page') return;
            tab.click();
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Project navigation is unavailable: ${area}');
  })();`;
}

function openOwnerDraft(cardId: string): string {
  return `${selectTeamArea('cards')}
    await (async () => {
      const id = ${JSON.stringify(cardId)};
      const target = () => document.getElementById('board-card-' + id);
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const drawer = document.querySelector('.card-drawer');
        if (!drawer && target()?.checkVisibility()) target().click();
        if (drawer?.querySelector('h2')?.id === 'card-dialog-title-' + id) {
          const group = drawer.querySelector('details.card-team-draft');
          if (group && !group.open) group.querySelector('summary').click();
          if (group?.querySelector('.team-card-draft textarea:enabled:not([readonly])')?.checkVisibility() &&
            group.querySelector('.team-card-presence-state')?.dataset.state === 'live') return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('The live shared draft did not open on the canonical board card.');
    })();`;
}

const openTeamRights = `(async () => {
  const tools = await wait(() => document.querySelector('.team-workspace-header-actions .board-more-tools'), 'team actions');
  if (!tools.open) tools.querySelector('summary').click();
  const button = await wait(() => tools.open && tools.querySelector('.team-manage-access'), 'owner access settings');
  if (!button.checkVisibility()) throw new Error('The owner access settings are hidden.');
  button.click();
  return wait(() => document.querySelector('dialog.team-access-dialog[open] .team-workspace-hosted'),
    'hosted Team access dialog');
})()`;

const closeTeamAccess = `{
  const close = await wait(() => document.querySelector('dialog.team-access-dialog[open] button[aria-label="Schließen"]:enabled'),
    'enabled Team dialog close action');
  if (!close.checkVisibility()) throw new Error('The Team dialog close action is hidden.');
  close.click();
  await wait(() => !document.querySelector('dialog.team-access-dialog'), 'closed Team dialog');
}`;

async function captureTeamColorSurface(window: BrowserWindow, surface: 'card' | 'whiteboard', selector: string): Promise<void> {
  const directory = process.env.BRANCHLOOM_TEAM_COLOR_CAPTURE_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  const originalSize = window.getSize();
  const wasVisible = window.isVisible();
  const originalTheme = await window.webContents.executeJavaScript(`(() => ({
    theme: document.documentElement.dataset.theme, palette: document.documentElement.dataset.palette,
  }))()`);
  try {
    window.showInactive();
    for (const [label, width, height, appearance] of [
      ['wide-light', 1440, 900, 'light'], ['wide-dark', 1440, 900, 'dark'],
      ['narrow-light', 430, 760, 'light'], ['narrow-dark', 430, 760, 'dark'],
    ] as const) {
      window.setSize(width, height);
      await window.webContents.executeJavaScript(`(() => {
        document.documentElement.dataset.theme = ${JSON.stringify(appearance)};
        document.documentElement.dataset.palette = ${JSON.stringify(appearance === 'dark' ? 'ink' : 'stone')};
        document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' });
      })()`);
      await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      writeFileSync(join(directory, `${surface}-${label}.png`), (await window.capturePage()).toPNG());
    }
  } finally {
    window.setSize(originalSize[0]!, originalSize[1]!);
    await window.webContents.executeJavaScript(`(() => {
      const original = ${JSON.stringify(originalTheme)};
      if (original.theme) document.documentElement.dataset.theme = original.theme;
      else delete document.documentElement.dataset.theme;
      if (original.palette) document.documentElement.dataset.palette = original.palette;
      else delete document.documentElement.dataset.palette;
    })()`);
    if (!wasVisible) window.hide();
  }
}

/** Exercises the actual renderer, preload, IPC, encrypted owner storage, and loopback host. */
export async function runTeamWorkspaceVisibleSmoke(window: BrowserWindow, store: StudioStore,
  projectPath: string, host: TeamLocalService): Promise<void> {
  const boardScreenshot = process.env.BRANCHLOOM_TEAM_BOARD_OVERVIEW_SCREENSHOT;
  const narrowBoardScreenshot = process.env.BRANCHLOOM_TEAM_BOARD_NARROW_SCREENSHOT;
  const darkBoardScreenshot = process.env.BRANCHLOOM_TEAM_BOARD_DARK_SCREENSHOT;
  const dragBoardScreenshot = process.env.BRANCHLOOM_TEAM_BOARD_DRAG_SCREENSHOT;
  const aiScreenshot = process.env.BRANCHLOOM_TEAM_AI_SCREENSHOT;
  const aiSuccessModel = process.env.BRANCHLOOM_TEAM_AI_SUCCESS_MODEL;
  const notificationScreenshot = process.env.BRANCHLOOM_NOTIFICATION_SCREENSHOT;
  const notificationNarrowScreenshot = process.env.BRANCHLOOM_NOTIFICATION_NARROW_SCREENSHOT;
  const projectName = boardScreenshot ? 'Fieldnotes' : 'Synthetic team project';
  const project = store.createProject({ name: projectName, path: projectPath });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: boardScreenshot ? 'Plan workspace permissions' : 'Shared planning card',
    description: boardScreenshot ? 'Decide who can approve plans and invite reviewers.' : 'Accepted source description',
    ...(boardScreenshot ? { priority: 'high' as const, labels: ['Team'] } : {}) });
  await new Promise<void>((resolve, reject) => {
    window.webContents.once('did-finish-load', () => resolve());
    window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
    window.webContents.reload();
  });
  if (boardScreenshot) {
    const columns = store.snapshot(project.id).columns;
    const sampleAgent = store.saveAgent({ name: 'Atlas', kind: 'custom', command: 'node', args: [], model: null, enabled: true });
    if (columns[1]) store.updateColumn({ id: columns[1].id, agentId: sampleAgent.id });
    if (columns[2]) store.updateColumn({ id: columns[2].id, agentId: sampleAgent.id });
    store.createCard({ projectId: project.id, columnId: columns[0]!.id,
      title: 'Clarify the first project step', description: 'Show what a local folder import will index.', priority: 'medium', labels: ['Onboarding'] });
    store.createCard({ projectId: project.id, columnId: columns[1]?.id ?? columns[0]!.id,
      title: 'Review invitation flow', description: 'Keep project and team permissions distinct.', priority: 'medium', labels: ['Review'] });
    const runningPreviewCard = store.createCard({ projectId: project.id, columnId: columns[2]?.id ?? columns[0]!.id,
      title: 'Make board filters keyboard friendly', description: 'Keep search and filter state in view.', labels: ['Board'] });
    const runningPreview = store.createSession({ cardId: runningPreviewCard.id, agentId: sampleAgent.id });
    store.appendOutput(runningPreview.id, 'read  src/renderer/board-filters.ts\nedit  keyboard navigation for the filter row\ncheck focused controls in the preview\n');
    store.createCard({ projectId: project.id, columnId: columns[1]?.id ?? columns[0]!.id,
      title: 'Sketch project navigation', description: 'Compare the first route with the approved draft.', labels: ['Design'] });
    store.createCard({ projectId: project.id, columnId: columns[2]?.id ?? columns[0]!.id,
      title: 'Recover interrupted agent runs', description: 'Keep the last session and worktree available.', priority: 'high', labels: ['Agents'] });
    if (columns[3]) store.createCard({ projectId: project.id, columnId: columns[3].id,
      title: 'Inspect agent changes', description: 'Compare the diff with the card acceptance notes.', labels: ['Review'] });
    if (columns[4]) store.createCard({ projectId: project.id, columnId: columns[4].id,
      title: 'Check release notes', description: 'Confirm that the visible changes are documented.', labels: ['Docs'] });
    const boardReady = await window.webContents.executeJavaScript(`(async () => {
      for (let attempt = 0; attempt < 120 && !document.querySelector('#project-select'); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      const select = document.querySelector('#project-select');
      if (!(select instanceof HTMLSelectElement)) throw new Error('Synthetic board selector is missing.');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, ${JSON.stringify(project.id)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
      for (let attempt = 0; attempt < 120; attempt += 1) {
        if (document.querySelector('.board-columns')?.textContent?.includes('Make board filters keyboard friendly')) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Synthetic board did not settle for screenshot.');
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if (boardReady && typeof boardReady === 'object' && 'smokeError' in boardReady) throw new Error(String(boardReady.smokeError));
    if (window.isVisible()) throw new Error('Board screenshot must not take over the active desktop.');
    const originalSize = window.getSize();
    try {
      window.setSize(1440, 900);
      await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      writeFileSync(boardScreenshot, (await window.capturePage()).toPNG());
      if (notificationScreenshot) {
        await window.webContents.executeJavaScript(`(() => document.querySelector('.notification-trigger')?.click())()`);
        await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        writeFileSync(notificationScreenshot, (await window.capturePage()).toPNG());
        await window.webContents.executeJavaScript(`(() => document.querySelector('.notification-trigger')?.click())()`);
      }
      if (narrowBoardScreenshot) {
        window.setSize(430, 760);
        await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const cardTop = await window.webContents.executeJavaScript(`(() => document.querySelector('.board-card-wrap')?.getBoundingClientRect().top ?? Infinity)()`);
        if (cardTop >= 760) throw new Error('Board cards are below the first narrow viewport.');
        writeFileSync(narrowBoardScreenshot, (await window.capturePage()).toPNG());
        const moreMenuFits = await window.webContents.executeJavaScript(`(() => {
          const actions = document.querySelector('.board-more-tools');
          if (!(actions instanceof HTMLDetailsElement)) return false;
          actions.querySelector('summary')?.click();
          const menu = actions.querySelector('.board-more-tools-content');
          const rect = menu?.getBoundingClientRect();
          const firstAction = menu?.querySelector('button');
          const fits = actions.open && rect && rect.left >= 0 && rect.right <= window.innerWidth && firstAction instanceof HTMLButtonElement;
          actions.querySelector('summary')?.click();
          return Boolean(fits);
        })()`);
        if (!moreMenuFits) throw new Error('Board secondary actions overflow the narrow viewport.');
        if (notificationNarrowScreenshot) {
          await window.webContents.executeJavaScript(`(() => document.querySelector('.notification-trigger')?.click())()`);
          await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          writeFileSync(notificationNarrowScreenshot, (await window.capturePage()).toPNG());
          await window.webContents.executeJavaScript(`(() => document.querySelector('.notification-trigger')?.click())()`);
        }
      }
      if (darkBoardScreenshot) {
        window.setSize(1440, 900);
        await window.webContents.executeJavaScript(`(async () => {
          const toggle = document.querySelector('.theme-toggle');
          if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is missing.');
          toggle.click();
          for (let attempt = 0; attempt < 30 && document.documentElement.dataset.theme !== 'dark'; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 20));
          if (document.documentElement.dataset.theme !== 'dark') throw new Error('Dark board theme did not activate.');
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        })()`);
        await new Promise((resolve) => setTimeout(resolve, 180));
        writeFileSync(darkBoardScreenshot, (await window.capturePage()).toPNG());
        await window.webContents.executeJavaScript(`(() => document.querySelector('.theme-toggle')?.click())()`);
      }
      if (dragBoardScreenshot) {
        window.setSize(1440, 900);
        await window.webContents.executeJavaScript(`(() => {
          const card = document.querySelector('.board-card-wrap .task-card');
          const columns = [...document.querySelectorAll('.board-column')];
          if (!(card instanceof HTMLButtonElement) || columns.length < 2) throw new Error('Draggable synthetic board card is missing.');
          const start = card.getBoundingClientRect();
          const target = columns[1].getBoundingClientRect();
          const transfer = new DataTransfer();
          card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: start.left + 32, clientY: start.top + 24 }));
          window.__syntheticDragTransfer = transfer;
          window.__syntheticDragTarget = { x: target.left + 80, y: target.top + 110 };
          return true;
        })()`);
        await window.webContents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const previewReady = await window.webContents.executeJavaScript(`(() => {
          const target = document.querySelectorAll('.board-column')[1];
          target?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__syntheticDragTransfer, clientX: window.__syntheticDragTarget.x, clientY: window.__syntheticDragTarget.y }));
          return Boolean(document.querySelector('.board-drag-preview'));
        })()`);
        await window.webContents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const targetReady = await window.webContents.executeJavaScript(`(() => Boolean(document.querySelector('.board-column.is-drop-target')))()`);
        if (!previewReady || !targetReady) throw new Error(`Synthetic drag feedback is incomplete (preview: ${previewReady}, target: ${targetReady}).`);
        writeFileSync(dragBoardScreenshot, (await window.capturePage()).toPNG());
        await window.webContents.executeJavaScript(`(() => {
          document.querySelector('.board-card-wrap .task-card')?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__syntheticDragTransfer }));
          delete window.__syntheticDragTransfer;
          delete window.__syntheticDragTarget;
        })()`);
      }
      await window.webContents.executeJavaScript(`(() => {
        const actions = document.querySelector('.board-more-tools');
        const filters = document.querySelector('.board-filter-options');
        if (!(actions instanceof HTMLDetailsElement) || !(filters instanceof HTMLDetailsElement)) throw new Error('Board menus are missing.');
        actions.querySelector('summary')?.click();
        if (!actions.open || !actions.textContent?.includes('Trello-Ideen sammeln') || !actions.textContent?.includes('UI-Prüfung')) throw new Error('Board actions did not open.');
        actions.querySelector('summary')?.click();
        filters.querySelector('summary')?.click();
        if (!filters.open || filters.querySelectorAll('.filter-choice').length < 3) throw new Error('Board filters did not open.');
        filters.querySelector('summary')?.click();
        return true;
      })()`);
    } finally {
      store.finishSession(runningPreview.id, 'stopped', null);
      window.setSize(originalSize[0]!, originalSize[1]!);
    }
  }
  const result = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label, attempts = 120) => {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team workspace smoke timed out: ' + label);
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, ${JSON.stringify(project.id)}); select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label')
      === ${JSON.stringify(`Projekt auswählen: ${projectName}`)} && document.querySelector('.board-columns'), 'selected project board');
    const team = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.getAttribute('aria-label') === 'Team'), 'team button');
    team.click();
    const section = await wait(() => document.querySelector('.team-entry .team-entry-actions'), 'Team entry');
    const action = label => [...section.querySelectorAll('button')]
      .find(button => button.textContent.trim() === label && button.checkVisibility());
    if (!action('Team beitreten') || !action('Gerät verbinden') || !action('Projekt mit Team teilen'))
      throw new Error('Joining, sharing or device entry missing.');
    action('Team beitreten').click();
    await wait(() => document.querySelector('.account-hub .team-workspace-code-join')?.checkVisibility(), 'invitation entry');
    document.querySelector('.account-hub > header button:last-child').click();
    await wait(() => !document.querySelector('.account-hub'), 'dismiss invitation');
    const create = action('Neues lokales Team erstellen');
    if (!create) throw new Error('Local team creation is missing.');
    create.click();
    const createForm = () => document.querySelector('.account-hub form.team-workspace-create');
    const form = await wait(() => createForm()?.checkVisibility() && createForm(), 'create form');
    const inputs = form.querySelectorAll('input');
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    inputSetter.call(inputs[0], 'Synthetic team'); inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    inputSetter.call(inputs[1], 'Owner'); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    // Let controlled React inputs commit before submitting their state-backed values.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const readyForm = await wait(createForm, 'create form after input');
    const readyInputs = readyForm.querySelectorAll('input');
    if (readyInputs[0]?.value !== 'Synthetic team' || readyInputs[1]?.value !== 'Owner')
      throw new Error('Team workspace smoke inputs were not accepted by the form.');
    let submitted = false;
    readyForm.addEventListener('submit', () => { submitted = true; }, { once: true });
    const createButton = readyForm.querySelector('button[type="submit"]:enabled');
    if (!createButton?.checkVisibility() || createButton.textContent.trim() !== 'Auf diesem Gerät erstellen')
      throw new Error('Visible local creation action is missing.');
    createButton.click();
    if (!submitted) throw new Error('Team workspace form did not submit; valid=' + readyForm.checkValidity()
      + '; inputs=' + JSON.stringify([...readyInputs].map((input) => ({ value: input.value,
        type: input.type, placeholder: input.placeholder, required: input.required,
        valid: input.validity.valid, validationMessage: input.validationMessage }))));
    await wait(() => {
      const error = document.querySelector('.team-workspace-settings [role="alert"]')?.textContent;
      if (error) throw new Error('Team workspace creation failed: ' + error);
      return document.querySelector('.team-workspace-header h2')?.textContent === 'Synthetic team' &&
        document.querySelector('.team-work-area-switch [data-area="members"][aria-current="page"]') &&
        document.querySelector('.team-members-list')?.checkVisibility() &&
        document.querySelector('.team-members-list')?.textContent?.includes('Owner');
    }, 'hosted workspace with visible owner roster', 400).catch((error) => {
      const current = document.querySelector('.team-workspace-settings');
      const pendingForm = createForm();
      const submit = pendingForm?.querySelector('button[type="submit"]');
      throw new Error(error.message + '; form=' + Boolean(pendingForm)
        + '; valid=' + (pendingForm?.checkValidity() ?? 'missing')
        + '; busy=' + (submit?.disabled ?? 'missing') + ': '
        + (current?.textContent ?? 'team settings unavailable').slice(-600));
    });
    ${selectTeamArea('reviews')}
    await wait(() => document.querySelector('.decision-quiet')?.checkVisibility() &&
      document.querySelector('.team-member-review-inbox')?.checkVisibility() === false, 'empty owner result inbox');
    ${selectTeamArea('members')}
    const hosted = await window.studio.hostedTeamProject(${JSON.stringify(project.id)});
    if (hosted.name !== 'Synthetic team' || hosted.members.length !== 1) throw new Error('Team creation was not persisted.');
    const inviteEntry = document.querySelector('.team-workspace-header-actions .primary-button');
    if (!inviteEntry?.checkVisibility() || inviteEntry.textContent.trim() !== 'Einladen')
      throw new Error('Team invitation entry is missing.');
    inviteEntry.click();
    const dialog = await wait(() => document.querySelector('dialog.team-access-dialog[open]'), 'invitation dialog');
    const inviteButton = await wait(() => [...dialog.querySelectorAll('.team-workspace-invite button:enabled')]
      .find((button) => button.checkVisibility() && button.textContent.trim() === 'Einladung erstellen'), 'invitation action');
    inviteButton.click();
    const code = await wait(() => dialog.querySelector('.team-workspace-invitation input')?.value, 'invitation');
    if (!/^BL1\\./.test(code)) throw new Error('Team invitation is malformed.');
    if (!dialog.querySelector('.team-workspace-invitation')?.checkVisibility()) throw new Error('Team invitation is hidden.');
    ${closeTeamAccess}
    return { workspaceId: hosted.workspaceId, coordinatorUrl: hosted.coordinatorUrl, code };
  })()`) as { workspaceId: string; coordinatorUrl: string; code: string };
  const parsedInvite = readTeamInviteCode(result.code);
  if (parsedInvite.coordinatorUrl !== result.coordinatorUrl) throw new Error('Team invitation points to another coordinator.');
  const response = await fetch(`${result.coordinatorUrl}/v1/workspace`, { headers: {
    Authorization: `Bearer ${'invalid'.padEnd(43, '_')}`,
  } });
  if (response.status !== 401) throw new Error('Coordinator accepted an invalid credential.');
  const secondPath = join(projectPath, 'second-project');
  mkdirSync(secondPath);
  const secondProject = store.createProject({ name: 'Private second project', path: secondPath });
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const guestRoot = join(projectPath, 'team-guest');
  mkdirSync(guestRoot);
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, safeStorage),
    new TeamJoinAttemptStore(guestRoot, safeStorage), fetch, undefined, undefined, undefined,
    new TeamProjectMessageOutboxStore(guestRoot,
      new TeamSecretStorage(guestRoot, safeStorage, 'team-project-message-outbox')));
  const joined = await guest.beginJoin({ coordinatorUrl: result.coordinatorUrl,
    inviteSecret: parsedInvite.inviteSecret, displayName: 'Guest' });
  if (joined.workspaceId !== result.workspaceId) throw new Error('Guest joined another workspace.');
  const firstRoster = await guest.projectMembers({ workspaceId: result.workspaceId, projectId: project.id });
  if (firstRoster.length !== 2 || !firstRoster.some((member) => member.id === joined.memberId && member.canEditDraft)
    || !firstRoster.some((member) => member.displayName === 'Owner' && member.role === 'owner')) {
    throw new Error('Joined guest cannot inspect the authenticated project roster.');
  }
  await guest.setCardTitle({ workspaceId: result.workspaceId, projectId: project.id, cardId: card.id,
    title: 'Unapproved member title', expectedRevision: 0, mutationId: randomUUID() }).then(
    () => { throw new Error('An editor changed the canonical card title without admin approval.'); },
    (reason: unknown) => { if (!String(reason).includes('not permitted')) throw reason; });
  if (store.card(card.id).title !== card.title) throw new Error('An editor changed the canonical card title.');
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Second project smoke timed out: ' + label);
    };
    const selector = await wait(() => document.querySelector('#project-select option[value="${secondProject.id}"]')?.parentElement,
      'local second project option');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(selector, ${JSON.stringify(secondProject.id)});
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-name')?.textContent?.trim() ===
      ${JSON.stringify(secondProject.name)}, 'selected second project');
    const team = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.getAttribute('aria-label') === 'Team'), 'team navigation');
    team.click();
    const section = await wait(() => document.querySelector('.team-entry .team-entry-actions'),
      'unlinked project Team entry');
    if (document.querySelector('.team-work-area-switch')) throw new Error('Unlinked project showed another project’s Team.');
    const share = await wait(() => [...section.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Projekt mit Team teilen' && button.checkVisibility()), 'share project');
    share.click();
    const attach = await wait(() => document.querySelector('.account-hub .account-project'), 'existing team');
    if (!attach.checkVisibility() || attach.dataset.workspaceId !== ${JSON.stringify(result.workspaceId)} ||
      !attach.textContent.includes('Synthetic team')) throw new Error('Project attachment offered a different team.');
    attach.click();
    const confirm = await wait(() => [...document.querySelectorAll('.account-hub button')]
      .find((button) => button.textContent === 'Projekt hinzufügen bestätigen'), 'attach confirmation');
    if (await window.studio.hostedTeamProject(${JSON.stringify(secondProject.id)}))
      throw new Error('Linked before confirmation.');
    confirm.click();
    await wait(async () => (await window.studio.hostedTeamProject(${JSON.stringify(secondProject.id)}))?.defaultMemberAccess === 'none',
      'private project default');
    await wait(() => !document.querySelector('.team-entry'), 'completed attachment');
    ${selectTeamArea('members')}
    await wait(() => document.querySelector('.team-workspace-switches [data-project-id="${secondProject.id}"]')?.textContent ===
      ${JSON.stringify(secondProject.name)}, 'attached second project in header');
    return true;
  })()`);
  if ((await guest.workspace(result.workspaceId)).projects.some((item) => item.id === secondProject.id)) {
    throw new Error('A newly attached project was visible to the guest before its grant.');
  }
  await guest.projectMembers({ workspaceId: result.workspaceId, projectId: secondProject.id }).then(
    () => { throw new Error('Guest read a private project roster before its grant.'); },
    (reason: unknown) => { if (!String(reason).includes('not permitted')) throw reason; },
  );
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team role smoke timed out: ' + label);
    };
    const menu = await wait(() => [...document.querySelectorAll('.team-members-list li')]
      .find((item) => item.textContent?.includes('Guest'))?.querySelector('.team-member-menu'), 'member menu');
    if (!menu.open) menu.querySelector(':scope > summary').click();
    const roleControl = await wait(() => menu.open && menu.querySelector('.team-member-role-control'), 'owner role control');
    if (!roleControl.checkVisibility()) throw new Error('Owner role control is hidden.');
    roleControl.querySelector('summary').click();
    const select = roleControl.querySelector('select');
    const button = roleControl.querySelector('button');
    if (!(select instanceof HTMLSelectElement) || !(button instanceof HTMLButtonElement)) throw new Error('Role control is incomplete.');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'developer'); select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => button.checkVisibility() && !button.disabled, 'role review action');
    button.click();
    await wait(() => button.textContent?.includes('bestätigen'), 'role confirmation');
    button.click();
    await wait(async () => (await window.studio.hostedTeamProject(${JSON.stringify(secondProject.id)}))?.members
      .some((item) => item.id === ${JSON.stringify(joined.memberId)} && item.role === 'developer' && item.roleRevision === 1), 'saved member role');
    return true;
  })()`);
  if (!(await guest.projectMembers({ workspaceId: result.workspaceId, projectId: project.id }))
    .some((member) => member.id === joined.memberId && member.role === 'developer' && member.canEditDraft)) {
    throw new Error('Guest project roster did not reflect the new role.');
  }
  const guestColor = memberColor(joined.memberId, null) === 'green' ? 'rose' : 'green';
  await guest.changeMemberColor({ workspaceId: result.workspaceId, projectId: project.id,
    memberId: joined.memberId, colorKey: guestColor, expectedRevision: 0, mutationId: randomUUID() });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Second project grant timed out: ' + label);
    };
    ${selectTeamArea('members')}
    const setup = await ${openTeamRights};
    const refresh = await wait(() => [...setup.querySelectorAll('button')]
      .find((button) => button.textContent === 'Mitglieder aktualisieren'), 'member refresh');
    refresh.click();
    const member = await wait(() => [...setup.querySelectorAll('.team-workspace-members li')]
      .find((item) => item.textContent?.includes('Guest')), 'guest member');
    const rights = member.querySelector('.team-workspace-member-rights');
    if (!(rights instanceof HTMLDetailsElement)) throw new Error('Project rights are unavailable.');
    rights.querySelector('summary').click();
    const access = rights.querySelector('select');
    if (!(access instanceof HTMLSelectElement) || !access.textContent?.includes('Projektstandard: kein Zugang')) {
      throw new Error('The new project did not show its private default.');
    }
    await wait(() => !access.disabled, 'enabled project access');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(access, 'read'); access.dispatchEvent(new Event('change', { bubbles: true }));
    try {
      await wait(async () => (await window.studio.hostedTeamProject(${JSON.stringify(secondProject.id)}))?.members
        .some((item) => item.id === ${JSON.stringify(joined.memberId)} && item.projectAccess === 'read'), 'saved read access');
    } catch (reason) {
      const current = await window.studio.hostedTeamProject(${JSON.stringify(secondProject.id)});
      throw new Error(String(reason) + '; members=' + JSON.stringify(current?.members.map((item) => ({
        id: item.id, name: item.displayName, access: item.projectAccess }))) + '; ui=' + rights.textContent?.slice(0, 500));
    }
    await wait(() => access.checkVisibility() && access.value === 'read' && !access.disabled, 'visible saved access');
    ${closeTeamAccess}
    const selector = document.querySelector('#project-select');
    setter.call(selector, ${JSON.stringify(project.id)}); selector.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-name')?.textContent?.trim() ===
      ${JSON.stringify(projectName)}, 'selected original local project');
    ${selectTeamArea('members')}
    await wait(() => document.querySelector('.team-workspace-switches [data-project-id="${project.id}"]')?.textContent ===
      ${JSON.stringify(projectName)}, 'original project in Team header');
    const original = await ${openTeamRights};
    const originalRights = await wait(() => [...original.querySelectorAll('.team-workspace-members li')]
      .find((item) => item.textContent?.includes('Guest'))?.querySelector('.team-workspace-member-rights'), 'original project member');
    originalRights.querySelector('summary').click();
    await wait(() => originalRights.querySelector('select')?.checkVisibility() &&
      originalRights.querySelector('select')?.textContent?.includes('Teamrolle übernehmen'), 'original project rights');
    ${closeTeamAccess}
    return true;
  })()`);
  if (!(await guest.workspace(result.workspaceId)).projects.some((item) => item.id === secondProject.id)) {
    throw new Error('The granted guest cannot see the second project.');
  }
  const secondRoster = await guest.projectMembers({ workspaceId: result.workspaceId, projectId: secondProject.id });
  if (!secondRoster.some((member) => member.id === joined.memberId && member.projectAccess === 'read'
    && !member.canEditDraft && !member.canManageTask)) throw new Error('Guest roster did not reflect the new read-only right.');
  const guestWatch = new AbortController();
  let guestReady: () => void = () => undefined;
  let guestFailed: (error: unknown) => void = () => undefined;
  const guestPresence = new Promise<void>((resolve, reject) => { guestReady = resolve; guestFailed = reject; });
  const guestWatchTask = guest.streamCardDraft({ workspaceId: result.workspaceId, projectId: project.id, cardId: card.id },
    (event) => { if (event.type === 'presence') guestReady(); }, guestWatch.signal);
  void guestWatchTask.catch(guestFailed);
  await guestPresence;
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team workspace smoke timed out: ' + label);
    };
    ${openOwnerDraft(card.id)}
    const teamCard = () => document.getElementById(${JSON.stringify(`board-card-${card.id}`)});
    if (teamCard()?.querySelector('strong')?.textContent !== ${JSON.stringify(card.title)})
      throw new Error('The board does not show the requested team card.');
    const editor = document.querySelector('.card-team-draft textarea:enabled:not([readonly])');
    const assignee = await wait(() => {
      const field = document.querySelector('.hosted-card-assignee select[aria-label="Zuständige Person"]');
      return field?.checkVisibility() && [...field.options].some((option) => option.value === ${JSON.stringify(joined.memberId)}) && field;
    }, 'human assignee control').catch((reason) => { throw new Error(String(reason) + '; detail=' +
      document.querySelector('.hosted-card-assignee')?.textContent?.slice(0, 400)); });
    const assigneeSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    assigneeSetter.call(assignee, ${JSON.stringify(joined.memberId)});
    assignee.dispatchEvent(new Event('change', { bubbles: true }));
    const assign = await wait(() => [...document.querySelectorAll('.hosted-card-assignee button')]
      .find((button) => button.textContent?.includes('Zuweisen') && !button.disabled), 'assign member action');
    assign.click();
    await wait(async () => (await window.studio.teamBoard({ workspaceId: ${JSON.stringify(result.workspaceId)},
      projectId: ${JSON.stringify(project.id)} })).cards.find((item) => item.id === ${JSON.stringify(card.id)})
      ?.assigneeMemberId === ${JSON.stringify(joined.memberId)}, 'persisted human assignee');
    await wait(() => document.querySelector('.hosted-card-assignee > span')?.textContent?.includes('Guest'),
      'visible human assignee');
    await wait(() => teamCard()?.querySelector('.team-card-assignee-identity')?.textContent?.includes('Guest'),
      'human assignee on the shared card');
    await wait(() => teamCard()?.querySelector('.team-card-assignee-monogram')?.getAttribute('data-color') === ${JSON.stringify(guestColor)},
      'project color on the assigned card');
    const form = document.querySelector('.card-drawer .card-metadata-group');
    const priority = form.querySelector('select[aria-label="Teamkarten-Priorität"]');
    const column = form.querySelector('select[aria-label="Teamkarten-Spalte"]');
    if (!priority?.checkVisibility() || !column?.checkVisibility()) throw new Error('Priority or column editor is hidden.');
    const nextPriority = priority.value === 'high' ? 'urgent' : 'high';
    const currentRevision = async () => (await window.studio.teamBoard({ workspaceId: ${JSON.stringify(result.workspaceId)},
      projectId: ${JSON.stringify(project.id)}, focusCardId: ${JSON.stringify(card.id)} })).cards
      .find((item) => item.id === ${JSON.stringify(card.id)});
    const previous = await currentRevision();
    const checkRevision = (revision) => form.dataset.teamRevision === String(revision);
    await wait(() => checkRevision(previous.revision), 'current assignment revision before priority change');
    assigneeSetter.call(priority, nextPriority); priority.dispatchEvent(new Event('change', { bubbles: true }));
    const applyPriority = await wait(() => priority.closest('.team-card-priority').querySelector('.secondary-button:enabled'), 'priority action');
    applyPriority.click();
    const prioritized = await wait(async () => {
      const saved = await currentRevision();
      return saved?.priority === nextPriority && saved.revision > previous.revision && saved;
    }, 'revisioned team priority command');
    await wait(() => teamCard()?.dataset.priority === nextPriority && checkRevision(prioritized.revision) &&
      form.textContent.includes('Priorität gespeichert.'), 'refreshed card priority before moving');
    const destination = [...column.options].find((option) => option.value !== column.value);
    if (!destination) throw new Error('Team board needs another column for a visible move.');
    assigneeSetter.call(column, destination.value); column.dispatchEvent(new Event('change', { bubbles: true }));
    const applyColumn = await wait(() => column.closest('.team-card-priority').querySelector('.secondary-button:enabled'), 'move action');
    applyColumn.click();
    const moved = await wait(async () => {
      const current = await currentRevision();
      return current?.columnId === destination.value && current.revision > prioritized.revision && current;
    }, 'revisioned team column move');
    await wait(() => teamCard()?.closest('.board-column')?.dataset.columnId === destination.value &&
      checkRevision(moved.revision) && form.textContent.includes('Spalte gespeichert.') &&
      document.querySelector('.card-drawer .drawer-header small')?.textContent.includes(destination.textContent),
      'visible move confirmation');
    await wait(() => document.querySelector('.team-card-presence')?.textContent?.includes('Live verbunden') &&
      document.querySelector('.team-card-presence')?.textContent?.includes('Owner') &&
      document.querySelector('.team-card-presence')?.textContent?.includes('Guest'), 'live team presence');
    await wait(() => document.querySelector('.team-card-presence-person[data-color=${JSON.stringify(guestColor)}]')?.textContent?.includes('Guest'),
      'project color on a live draft participant');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(editor, 'Owner note. '); editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(async () => (await window.studio.teamCardDraft({ workspaceId: ${JSON.stringify(result.workspaceId)},
      projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} })).revision === 1, 'saved owner edit');
    return true;
  })()`);
  await captureTeamColorSurface(window, 'card', '.team-card-draft');
  // A concurrent host edit must keep the owner's unsaved input visible, then
  // the explicit reload and click must update the same card for both clients.
  await window.webContents.executeJavaScript(`(() => {
    const input = document.querySelector('.team-card-title-control input');
    if (!(input instanceof HTMLInputElement)) throw new Error('Owner title editor is unavailable.');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Title input setter is unavailable.');
    setter.call(input, 'Owner pending title'); input.dispatchEvent(new Event('input', { bubbles: true }));
    if (input.value !== 'Owner pending title') throw new Error('Owner title input was not accepted.');
    return true;
  })()`);
  store.updateCard({ id: card.id, title: 'Host intervened title' });
  window.showInactive();
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team title smoke timed out: ' + label);
    };
    const input = document.querySelector('.team-card-title-control input');
    const submit = document.querySelector('.team-card-title-control button[type="submit"]');
    if (!(input instanceof HTMLInputElement) || !(submit instanceof HTMLButtonElement))
      throw new Error('Owner title form is incomplete.');
    await wait(() => document.querySelector('.team-card-title-stale') && submit.disabled,
      'visible title revision conflict');
    if (input.value !== 'Owner pending title') throw new Error('A concurrent edit discarded the owner title input.');
    document.querySelector('.team-card-title-control > .text-button')?.click();
    await wait(() => document.querySelector('.team-card-title-control > .text-button')?.textContent?.includes('verwerfen'),
      'explicit title replacement confirmation');
    if (input.value !== 'Owner pending title') throw new Error('The first reload click discarded the owner title input.');
    document.querySelector('.team-card-title-control > .text-button')?.click();
    await wait(() => input.value === 'Host intervened title' && !document.querySelector('.team-card-title-stale'),
      'explicit current title reload');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter.call(input, 'Approved shared title'); input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(() => !submit.disabled, 'enabled owner title action');
    submit.click();
    await wait(async () => (await window.studio.teamBoard({ workspaceId: ${JSON.stringify(result.workspaceId)},
      projectId: ${JSON.stringify(project.id)} })).cards.find((item) => item.id === ${JSON.stringify(card.id)})
      ?.title === 'Approved shared title', 'saved owner title');
    await wait(() => document.getElementById(${JSON.stringify(`board-card-${card.id}`)})?.querySelector('strong')?.textContent ===
      'Approved shared title' && document.getElementById(${JSON.stringify(`card-dialog-title-${card.id}`)})?.textContent ===
      'Approved shared title', 'same selected card with new title');
    if (document.querySelector('.team-card-draft')?.getAttribute('aria-label') !== 'Gemeinsamer Entwurf für Approved shared title')
      throw new Error('The live draft did not receive the current canonical title.');
    return true;
  })()`);
  const sharedTitle = (await guest.board({ workspaceId: result.workspaceId, projectId: project.id }))
    .cards.find((item) => item.id === card.id);
  if (sharedTitle?.title !== 'Approved shared title' || store.card(card.id).id !== card.id)
    throw new Error('The second client did not read the approved title on the same card ID.');
  const titleLightScreenshot = process.env.BRANCHLOOM_TEAM_TITLE_LIGHT_SCREENSHOT;
  const titleDarkScreenshot = process.env.BRANCHLOOM_TEAM_TITLE_DARK_SCREENSHOT;
  if (titleLightScreenshot || titleDarkScreenshot) {
    const originalSize = window.getSize();
    try {
      window.setSize(1440, 900);
      await window.webContents.executeJavaScript(`(async () => {
        document.querySelector('.team-card-title-control')?.scrollIntoView({ block: 'center' });
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is unavailable.');
        if (document.documentElement.dataset.theme === 'dark') toggle.click();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      })()`);
      if (titleLightScreenshot) writeFileSync(titleLightScreenshot, (await window.capturePage()).toPNG());
      if (titleDarkScreenshot) {
        await window.webContents.executeJavaScript(`(async () => {
          document.querySelector('.theme-toggle')?.click();
          for (let attempt = 0; attempt < 40 && document.documentElement.dataset.theme !== 'dark'; attempt += 1)
            await new Promise((resolve) => setTimeout(resolve, 25));
          if (document.documentElement.dataset.theme !== 'dark') throw new Error('Dark title theme did not activate.');
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          await new Promise((resolve) => setTimeout(resolve, 180));
          const titleButton = document.querySelector('.team-card-title-row .secondary-button');
          const createButton = document.querySelector('.board-column .column-header-add');
          if (!(titleButton instanceof HTMLButtonElement) || !(createButton instanceof HTMLButtonElement) ||
            !titleButton.disabled || getComputedStyle(titleButton).opacity !== '1' ||
            (createButton.disabled && getComputedStyle(createButton).opacity !== '1') ||
            getComputedStyle(titleButton).backgroundColor === 'rgb(255, 255, 255)')
            throw new Error('Disabled team card controls are not legible in dark mode.');
        })()`);
        writeFileSync(titleDarkScreenshot, (await window.capturePage()).toPNG());
        await window.webContents.executeJavaScript(`(() => document.querySelector('.theme-toggle')?.click())()`);
      }
    } finally { window.hide(); window.setSize(originalSize[0]!, originalSize[1]!); }
  } else window.hide();
  const guestDocument = new Y.Doc();
  const memberCaptures = process.env.BRANCHLOOM_TEAM_MEMBER_CAPTURE_DIR;
  if (memberCaptures) {
    mkdirSync(memberCaptures, { recursive: true });
    const originalSize = window.getSize();
    window.showInactive();
    await window.webContents.executeJavaScript(`(async () => {
      ${selectTeamArea('members')}
      for (let attempt = 0; attempt < 120; attempt += 1) {
        if (document.querySelector('.team-members-list')?.checkVisibility() &&
          document.querySelector('.team-members-list')?.textContent?.includes('Letzte Kartenänderung:')) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('Persisted card edit did not appear in the visible member roster.');
    })()`);
    const theme = await window.webContents.executeJavaScript(`(() => ({
      theme: document.documentElement.dataset.theme, palette: document.documentElement.dataset.palette,
    }))()`);
    try {
      for (const [label, width, height, appearance] of [
        ['wide-light', 1440, 900, 'light'], ['wide-dark', 1440, 900, 'dark'],
        ['narrow-light', 430, 760, 'light'], ['narrow-dark', 430, 760, 'dark'],
      ] as const) {
        window.setSize(width, height);
        await window.webContents.executeJavaScript(`(() => {
          document.documentElement.dataset.theme = ${JSON.stringify(appearance)};
          document.documentElement.dataset.palette = ${JSON.stringify(appearance === 'dark' ? 'ink' : 'stone')};
          const header = document.querySelector('.team-workspace-header');
          if (!header?.checkVisibility()) throw new Error('Team header is missing from member capture.');
          header.scrollIntoView({ block: 'start', behavior: 'instant' });
        })()`);
        window.showInactive();
        await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        writeFileSync(join(memberCaptures, `${label}.png`), (await window.capturePage()).toPNG());
        window.hide();
      }
    } finally {
      window.setSize(originalSize[0]!, originalSize[1]!);
      await window.webContents.executeJavaScript(`(() => {
        const theme = ${JSON.stringify(theme)};
        if (theme.theme) document.documentElement.dataset.theme = theme.theme;
        else delete document.documentElement.dataset.theme;
        if (theme.palette) document.documentElement.dataset.palette = theme.palette;
        else delete document.documentElement.dataset.palette;
      })()`);
      await window.webContents.executeJavaScript(`(async () => { ${openOwnerDraft(card.id)} })()`);
    }
  }
  guestDocument.getText('body').insert(0, 'Guest note. ');
  const guestUpdate = Buffer.from(Y.encodeStateAsUpdate(guestDocument)).toString('base64');
  const guestResult = await guest.updateCardDraft({ workspaceId: result.workspaceId, projectId: project.id,
    cardId: card.id, mutationId: randomUUID(), update: guestUpdate });
  if (guestResult.revision !== 2) throw new Error('Guest draft edit did not follow owner edit.');
  await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const value = document.querySelector('.team-card-draft textarea')?.value ?? '';
      if (value.includes('Owner note.') && value.includes('Guest note.')) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Guest draft edit did not reach the visible owner editor.');
  })()`);
  if (store.snapshot(project.id).cards.find((item) => item.id === card.id)?.description !== card.description) {
    throw new Error('A draft edit changed the accepted card description.');
  }
  const ownerRoot = app.getPath('userData');
  const ownerConnection = await new TeamConnectionStore(ownerRoot,
    new TeamSecretStorage(ownerRoot, safeStorage, 'team-connections')).get(result.workspaceId);
  if (!ownerConnection) throw new Error('Synthetic owner connection is unavailable.');
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const value = await predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team rights smoke timed out: ' + label);
    };
    ${selectTeamArea('members')}
    const setup = await ${openTeamRights};
    const refresh = await wait(() => [...setup.querySelectorAll('button')]
      .find((button) => button.textContent === 'Mitglieder aktualisieren'), 'member refresh');
    refresh.click();
    const member = await wait(() => [...setup.querySelectorAll('.team-workspace-members li')]
      .find((item) => item.textContent?.includes('Guest')), 'joined member');
    const rights = member.querySelector('.team-workspace-member-rights');
    if (!(rights instanceof HTMLDetailsElement)) throw new Error('Project rights are unavailable.');
    rights.querySelector('summary').click();
    const allow = await wait(() => [...rights.querySelectorAll('button')]
      .find((button) => button.textContent === 'Aufgabensteuerung erlauben' && !button.disabled), 'task grant action');
    allow.click();
    const confirm = await wait(() => [...rights.querySelectorAll('button')]
      .find((button) => button.textContent === 'Aufgabensteuerung bestätigen'), 'task grant confirmation');
    confirm.click();
    await wait(async () => (await window.studio.hostedTeamProject(${JSON.stringify(project.id)}))?.members
      .some((item) => item.id === ${JSON.stringify(joined.memberId)} && item.extraCapabilities.includes('manage_task')),
      'persisted task grant');
    await wait(() => [...rights.querySelectorAll('.team-workspace-extra-right')].some((section) =>
      section.querySelector('strong')?.textContent === 'Aufgabensteuerung' &&
      section.querySelector('button:enabled')?.textContent === 'Zusatzrecht entfernen'), 'visible task grant');
    ${closeTeamAccess}
    ${openOwnerDraft(card.id)}
    return true;
  })()`);
  await window.webContents.executeJavaScript(`(() => {
    window.__teamCardRevisions = new Set();
    window.__stopTeamCardEventCheck = window.studio.onTeamDraftEvent((event) => {
      if ('event' in event && event.event.type === 'card') window.__teamCardRevisions.add(event.event.revision);
    });
    return true;
  })()`);
  const returnColumn = store.snapshot(project.id).columns[0]!.id;
  const beforeGuestMove = (await guest.board({ workspaceId: result.workspaceId, projectId: project.id }))
    .cards.find((item) => item.id === card.id);
  if (!beforeGuestMove) throw new Error('Guest cannot see the team card before moving it.');
  const guestMove = await guest.moveCard({ workspaceId: result.workspaceId, projectId: project.id, cardId: card.id,
    columnId: returnColumn, expectedRevision: beforeGuestMove.revision, mutationId: randomUUID() });
  await window.webContents.executeJavaScript(`(async () => {
    // A card event can arrive before the POST resolves. The board and the
    // drawer load their own snapshots after that event.
    const expected = ${guestMove.revision};
    try {
      for (let attempt = 0; attempt < 120 && !window.__teamCardRevisions.has(expected); attempt += 1)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!window.__teamCardRevisions.has(expected)) throw new Error('Guest card move event revision was not received.');
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const selected = document.getElementById(${JSON.stringify(`board-card-${card.id}`)});
        if (selected?.closest('.board-column')?.dataset.columnId === ${JSON.stringify(returnColumn)} &&
          document.querySelector('.card-drawer .card-metadata-group')?.dataset.teamRevision === String(expected) &&
          document.querySelector('.card-drawer .drawer-header small')?.textContent.includes(${JSON.stringify(store.snapshot(project.id).columns[0]!.name)})) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Guest card move did not reach the visible owner board and drawer.');
    } finally {
      window.__stopTeamCardEventCheck();
      delete window.__teamCardRevisions;
      delete window.__stopTeamCardEventCheck;
    }
  })()`);
  guestDocument.destroy();
  guestWatch.abort();
  await guestWatchTask;
  await host.close();
  await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (document.querySelector('.team-card-presence')?.textContent?.includes('unterbrochen')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The owner editor did not report the stopped coordinator.');
  })()`);
  await window.webContents.executeJavaScript(`(async () => {
    const editor = document.querySelector('.team-card-draft textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    if (!(editor instanceof HTMLTextAreaElement) || !setter || editor.disabled) {
      throw new Error('The disconnected owner editor is unavailable.');
    }
    setter.call(editor, editor.value + ' Offline owner note.');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pending = await window.studio.pendingTeamCardDraftUpdates({ workspaceId: ${JSON.stringify(result.workspaceId)},
        projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} });
      if (pending.length === 1 && document.querySelector('.team-card-draft .inline-error')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The disconnected owner edit was not stored in the encrypted outbox.');
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  const stillPending = await window.webContents.executeJavaScript(`window.studio.pendingTeamCardDraftUpdates({
    workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} })`) as Array<{ mutationId: string }>;
  if (stillPending.length !== 1 || !stillPending[0]?.mutationId) {
    throw new Error('The offline edit was lost or duplicated during a polling interval.');
  }
  if (await host.resumeSavedHost() !== result.coordinatorUrl) throw new Error('Coordinator did not reuse its saved port.');
  await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const pending = await window.studio.pendingTeamCardDraftUpdates({ workspaceId: ${JSON.stringify(result.workspaceId)},
        projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} });
      const draft = await window.studio.teamCardDraft({ workspaceId: ${JSON.stringify(result.workspaceId)},
        projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} });
      const text = document.querySelector('.team-card-draft textarea')?.value ?? '';
      if (document.querySelector('.team-card-presence')?.textContent?.includes('Live verbunden') && !pending.length &&
        draft.revision === 3 && text.includes('Guest note.') && text.includes('Owner note.') &&
        text.includes('Offline owner note.')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The owner editor did not replay its offline edit after coordinator restart.');
  })()`);
  if ((await guest.cardDraft({ workspaceId: result.workspaceId, projectId: project.id, cardId: card.id })).revision !== 3) {
    throw new Error('The replayed draft was not retained after coordinator restart.');
  }
  await new Promise((resolve) => setTimeout(resolve, 5_500));
  if ((await guest.cardDraft({ workspaceId: result.workspaceId, projectId: project.id, cardId: card.id })).revision !== 3) {
    throw new Error('A later poll replayed the same offline edit twice.');
  }
  await window.webContents.executeJavaScript(`(async () => { ${selectTeamArea('members')} })()`);
  const topbarSize = window.getSize();
  const topbarWasVisible = window.isVisible();
  try {
    window.showInactive();
    for (const width of [1280, 1260, 1240, 1200, 1024, 960, 850, 760, 700, 620, 430, 420]) {
      window.setSize(width, 800);
      await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const topbar = await window.webContents.executeJavaScript(`(() => {
        const searchElement = document.querySelector('.topbar-search-slot:not(.is-open)');
        const pauseElement = document.querySelector('.topbar-context .project-pause-button');
        const search = searchElement?.getBoundingClientRect();
        const pause = pauseElement?.getBoundingClientRect();
        const bar = document.querySelector('.topbar')?.getBoundingClientRect();
        const profile = document.querySelector('.topbar-actions .topbar-profile')?.getBoundingClientRect();
        return search && pause && bar && profile ? { viewportWidth: window.innerWidth, gap: pause.left - search.right,
          leftSpace: search.left - bar.left, rightSpace: Math.min(bar.right, window.innerWidth) - profile.right,
          centerOffset: Math.abs((search.left + search.right) / 2 - (bar.left + bar.right) / 2),
          searchPosition: getComputedStyle(searchElement).position, searchWidth: search.width,
          pauseWidth: pause.width } : null;
      })()`) as { viewportWidth: number; gap: number; leftSpace: number; rightSpace: number; centerOffset: number;
        searchPosition: string; searchWidth: number; pauseWidth: number } | null;
      if (process.env.BRANCHLOOM_TEAM_TOPBAR_SCREENSHOT)
        writeFileSync(process.env.BRANCHLOOM_TEAM_TOPBAR_SCREENSHOT.replace(/\.png$/, `-${width}.png`), (await window.capturePage()).toPNG());
      // The Windows runner may apply the compact search at a scaled viewport.
      // Center the visible field; the 38px compact button only needs clear space.
      if (!topbar || topbar.gap < 8 || (topbar.searchWidth > 50 && topbar.centerOffset > 2))
        throw new Error(`The project search overlaps Safe Stop at laptop width ${width}: ${JSON.stringify(topbar)}`);
      if (topbar.leftSpace < 0 || topbar.rightSpace < 0)
        throw new Error(`Team header actions exceed the window at width ${width}: ${JSON.stringify(topbar)}`);
      await window.webContents.executeJavaScript(`(async () => {
        const bar = document.querySelector('.topbar');
        const selectors = ['.project-chat-launcher', '.project-terminal-launcher', '.header-tools summary', '.topbar-profile', '.project-pause-button', '.quick-prompts-button'];
        const controls = selectors.map(selector => bar.querySelector(selector));
        const visible = el => el && el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
        if (!controls.every(visible)) throw new Error('Missing header control before project search at ' + innerWidth);
        const initial = controls.map(el => el.getBoundingClientRect().left);
        bar.querySelector('.search-trigger').click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const input = bar.querySelector('.search-inline input');
        if (!visible(input) || !controls.every(visible)) throw new Error('Project search hid header controls at ' + innerWidth);
        const field = input.closest('.search-input-wrap').getBoundingClientRect();
        controls.forEach((el, i) => {
          const r = el.getBoundingClientRect();
          if (Math.abs(initial[i] - r.left) > 1 || (field.left < r.right && field.right > r.left && field.top < r.bottom && field.bottom > r.top))
            throw new Error('Project search moved or covered ' + selectors[i] + ' at ' + innerWidth);
        });
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (bar.querySelector('.search-inline')) throw new Error('Project search did not dismiss');
      })()`);
    }
  } finally { window.setSize(topbarSize[0]!, topbarSize[1]!); if (!topbarWasVisible) window.hide(); }
  const screenshot = process.env.BRANCHLOOM_TEAM_WORKSPACE_SCREENSHOT;
  if (screenshot) {
    window.showInactive();
    await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    writeFileSync(screenshot, (await window.capturePage()).toPNG());
    window.hide();
  }
  const settingsScreenshot = process.env.BRANCHLOOM_SETTINGS_SCREENSHOT;
  const inkScreenshot = process.env.BRANCHLOOM_INK_THEME_SCREENSHOT;
  if (settingsScreenshot || inkScreenshot) {
    await window.webContents.executeJavaScript(`(async () => {
      const settings = document.querySelector('button[aria-label="Einstellungen"]');
      if (!(settings instanceof HTMLButtonElement)) throw new Error('Settings entry is missing.');
      settings.click();
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (document.querySelector('#settings-panel-app')) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const stone = document.querySelector('input[name="app-theme"][value="stone"]');
      if (!(stone instanceof HTMLInputElement)) throw new Error('Theme selector is missing.');
      stone.click();
      if (document.documentElement.dataset.palette !== 'stone' || document.documentElement.dataset.theme !== 'light') {
        throw new Error('Stone theme did not apply.');
      }
    })()`);
    window.showInactive();
    await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    if (settingsScreenshot) writeFileSync(settingsScreenshot, (await window.capturePage()).toPNG());
    if (inkScreenshot) {
      await window.webContents.executeJavaScript(`(() => {
        const ink = document.querySelector('input[name="app-theme"][value="ink"]');
        if (!(ink instanceof HTMLInputElement)) throw new Error('Ink theme is missing.');
        ink.click();
        if (document.documentElement.dataset.palette !== 'ink' || document.documentElement.dataset.theme !== 'dark') {
          throw new Error('Ink theme did not apply.');
        }
      })()`);
      await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      writeFileSync(inkScreenshot, (await window.capturePage()).toPNG());
    }
    window.hide();
  }
  const whiteboardScreenshot = process.env.BRANCHLOOM_TEAM_WHITEBOARD_SCREENSHOT;
  {
    const ownerCreated = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (predicate, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          const value = await predicate(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Shared Whiteboard smoke timed out: ' + label);
      };
      ${selectTeamArea('whiteboard')}
      await wait(() => document.querySelector('.team-wb-status')?.textContent?.includes('Live verbunden'), 'live canvas');
      // The stream and the initial canvas snapshot complete independently.
      const add = await wait(() => {
        const button = document.querySelector('.team-wb-tool-add:enabled');
        return button?.checkVisibility() && button;
      }, 'enabled Whiteboard add tool');
      if (!(add instanceof HTMLButtonElement)) throw new Error('Whiteboard add tool is missing.');
      add.click();
      const area = await wait(() => {
        const button = document.querySelector('.team-wb-tool-palette button[data-shape="card"]:enabled');
        return button?.checkVisibility() && button;
      }, 'area in element palette');
      if (!(area instanceof HTMLButtonElement)) throw new Error('New area tool is missing.');
      area.click();
      const title = await wait(() => document.querySelector('.team-wb-inspector input'), 'new area title');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (!(title instanceof HTMLInputElement) || !setter) throw new Error('New area input is missing.');
      title.focus();
      setter.call(title, 'Shared product direction'); title.dispatchEvent(new Event('input', { bubbles: true }));
      const rendered = await wait(() => Array.from(document.querySelectorAll('.team-wb-node:not(.team-wb-new-draft)'))
        .find(node => node.textContent?.includes('Shared product direction') &&
          node.getBoundingClientRect().width > 0), 'automatically saved draft node');
      const first = await wait(async () => {
        const nodes = await window.studio.teamWhiteboard({ workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} });
        return nodes.nodes.find((node) => node.title === 'Shared product direction');
      }, 'host saved draft node');
      if (!first || first.planState !== 'draft' || rendered.getAttribute('data-id') !== first.id)
        throw new Error('The visible sketch was not stored as the same draft.');
      return first.id;
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if (ownerCreated && typeof ownerCreated === 'object' && 'smokeError' in ownerCreated) throw new Error(String(ownerCreated.smokeError));
    const firstNodeId = String(ownerCreated);
    const second = await guest.mutateWhiteboard({ workspaceId: result.workspaceId, projectId: project.id, mutationId: randomUUID(),
      operation: { kind: 'create-node', title: 'Review the sketch together', x: 400, y: 180, shape: 'step' } });
    if (!second.node || second.node.planState !== 'draft') throw new Error('Guest sketch was not stored as a draft.');
    const secondNodeId = second.node.id;
    await window.webContents.executeJavaScript(`(async () => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if ([...document.querySelectorAll('.team-wb-node')].some((node) => node.textContent?.includes('Review the sketch together'))) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Second member sketch did not reach the visible owner canvas.');
    })()`);
    await exerciseTeamSubBoard(window, guest, { workspaceId: result.workspaceId, projectId: project.id });
    const whiteboardWatch = new AbortController();
    const guestClientId = randomUUID();
    let watchReady!: () => void;
    const ready = new Promise<void>((resolve) => { watchReady = resolve; });
    const watch = guest.streamWhiteboard({ workspaceId: result.workspaceId, projectId: project.id, clientId: guestClientId },
      () => watchReady(), whiteboardWatch.signal);
    try {
      await Promise.race([ready, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Guest Whiteboard watch did not connect.')), 5_000))]);
      await guest.setWhiteboardSelection({ workspaceId: result.workspaceId, projectId: project.id,
        clientId: guestClientId, nodeIds: [firstNodeId] });
      await window.webContents.executeJavaScript(`(async () => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (document.querySelector('.team-wb-presence-person[data-color=${JSON.stringify(guestColor)}]')?.textContent?.includes('Guest')) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Guest selection and project color are not visible on owner canvas.');
      })()`);
      await captureTeamColorSurface(window, 'whiteboard', '.team-shared-whiteboard');
      if (whiteboardScreenshot) {
        const originalSize = window.getSize();
        try {
          window.setSize(1440, 900);
          window.showInactive();
          await window.webContents.executeJavaScript(`(() => {
            document.querySelector('.team-shared-whiteboard')?.scrollIntoView({ block: 'start' });
            document.querySelector('.team-wb-tool-add')?.click();
          })()`);
          await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          writeFileSync(whiteboardScreenshot, (await window.capturePage()).toPNG());
        } finally { window.hide(); window.setSize(originalSize[0]!, originalSize[1]!); }
      }
    } finally { whiteboardWatch.abort(); await watch.catch(() => undefined); }
    // An impossible model exercises the real renderer -> preload -> authenticated
    // coordinator read -> fixed local Ollama request and its visible failure state.
    // It must not silently share a message or promote a Whiteboard draft.
    const beforeAiCards = store.snapshot(project.id).cards.length;
    const beforeAiMessages = (await guest.listProjectMessages({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId,
      projectId: project.id })).length;
    const missingSmokeModel = `branchloom-smoke-missing-${randomUUID()}`;
    const aiFailure = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (predicate, label) => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          const value = predicate(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Team Whiteboard AI smoke timed out: ' + label);
      };
      const node = [...document.querySelectorAll('.team-wb-node')]
        .find((item) => item.textContent?.includes('Shared product direction'));
      if (!(node instanceof HTMLElement)) throw new Error('Saved AI source box is not visible.');
      node.click();
      const open = await wait(() => document.querySelector('.team-wb-sidebar .wb-chat-open, .wb-chat-open'), 'private discussion');
      if (!(open instanceof HTMLButtonElement) || !open.checkVisibility()) throw new Error('Private chat trigger is missing.');
      open.click();
      const panel = await wait(() => document.querySelector('.project-chat-host .wb-chat-private .team-wb-ai-discussion'), 'AI discussion panel');
      if (!panel.checkVisibility() || !document.querySelector('.wb-chat-context')?.textContent?.includes('Shared product direction'))
        throw new Error('The saved selection is missing from private chat.');
      const provider = await wait(() => panel.querySelector('select[data-team-wb-ai="provider"]:enabled'), 'agent choice');
      if (provider.value === 'ollama') throw new Error('Local inference was unexpectedly preselected.');
      provider.value = 'ollama';
      provider.dispatchEvent(new Event('change', { bubbles: true }));
      const model = await wait(() => panel.querySelector('input:enabled') &&
        panel.querySelector('[role="status"]')?.textContent && !panel.querySelector('[role="status"]').textContent.includes('geladen…')
        && panel.querySelector('input'), 'explicitly selected local model');
      if (!panel.textContent?.includes('gespeicherte Box'))
        throw new Error('AI source scope was not explained in the visible panel.');
      const question = panel.querySelector('textarea');
      const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      const textareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (!(model instanceof HTMLInputElement) || !(question instanceof HTMLTextAreaElement) || !inputSetter || !textareaSetter)
        throw new Error('AI question controls are missing.');
      inputSetter.call(model, ${JSON.stringify(missingSmokeModel)});
      model.dispatchEvent(new Event('input', { bubbles: true }));
      textareaSetter.call(question, 'What does this saved box propose?');
      question.dispatchEvent(new Event('input', { bubbles: true }));
      const ask = await wait(() => [...panel.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('Antwort aus Quellen') && !button.disabled), 'AI ask button');
      ask.click();
      const error = await wait(() => panel.querySelector('[role="alert"]')?.textContent, 'local model failure');
      if (!error.includes('Ollama') || panel.querySelector('.team-wb-ai-answer') ||
        [...panel.querySelectorAll('button')].some((button) => button.textContent?.includes('Als meinen Entwurf teilen')))
        throw new Error('AI failure was not isolated from a shareable answer: ' + error);
      return error;
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if (aiFailure && typeof aiFailure === 'object' && 'smokeError' in aiFailure)
      throw new Error(String(aiFailure.smokeError));
    if (store.snapshot(project.id).cards.length !== beforeAiCards || store.activeSessionForProject(project.id) ||
      (await guest.listProjectMessages({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId, projectId: project.id })).length !== beforeAiMessages)
      throw new Error('Failed AI question changed a task, started an agent, or posted a team message.');
    if (aiScreenshot) {
      const originalSize = window.getSize();
      try {
        window.setSize(1440, 900);
        await window.webContents.executeJavaScript(`(() => {
          document.querySelector('.team-wb-ai-discussion')?.scrollIntoView({ block: 'center' });
          return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        })()`);
        window.showInactive();
        writeFileSync(aiScreenshot, (await window.capturePage()).toPNG());
      } finally { window.hide(); window.setSize(originalSize[0]!, originalSize[1]!); }
    }
    if (aiSuccessModel) {
      // Optional local acceptance: CI deliberately has no Ollama model. Keep
      // generation separate from the human Share click and check both states.
      const aiSuccess = await window.webContents.executeJavaScript(`(async () => {
        const wait = async (predicate, label, attempts = 1100) => {
          for (let attempt = 0; attempt < attempts; attempt += 1) {
            const value = predicate(); if (value) return value;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          throw new Error('Team AI success smoke timed out: ' + label + '; panel=' +
            (document.querySelector('.team-wb-ai-discussion')?.textContent ?? 'missing').slice(-600));
        };
        const panel = document.querySelector('.team-wb-ai-discussion');
        const model = panel?.querySelector('input');
        const question = panel?.querySelector('textarea');
        const modelSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        const questionSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (!(panel instanceof HTMLElement) || !panel.checkVisibility() ||
          !(model instanceof HTMLInputElement) || !(question instanceof HTMLTextAreaElement) ||
          !modelSetter || !questionSetter) throw new Error('Saved Whiteboard AI selection is unavailable.');
        modelSetter.call(model, ${JSON.stringify(aiSuccessModel)});
        model.dispatchEvent(new Event('input', { bubbles: true }));
        questionSetter.call(question, 'What is the exact title of the selected saved box? Cite its box ID.');
        question.dispatchEvent(new Event('input', { bubbles: true }));
        const ask = await wait(() => [...panel.querySelectorAll('button')]
          .find((button) => button.textContent?.includes('Antwort aus Quellen') && !button.disabled), 'enabled ask');
        ask.click();
        await wait(() => [...panel.querySelectorAll('button')]
          .some((button) => button.textContent?.includes('Prüft Quellen')), 'request started');
        const answer = await wait(() => {
          const alert = panel.querySelector('[role="alert"]')?.textContent;
          if (alert) throw new Error('Local model answer failed: ' + alert);
          return panel.querySelector('.team-wb-ai-answer');
        }, 'grounded local answer');
        if (!answer.textContent?.includes('Shared product direction') ||
          !answer.textContent?.includes('Revision') || !answer.textContent?.includes('keine Freigabe'))
          throw new Error('Local model answer was not visibly grounded in the saved box.');
        questionSetter.call(question, 'Which saved box did you use? Cite its box ID again.');
        question.dispatchEvent(new Event('input', { bubbles: true }));
        const followUp = await wait(() => [...panel.querySelectorAll('button')]
          .find((button) => button.textContent?.includes('Rückfrage aus Quellen') && !button.disabled),
        'enabled local follow-up');
        followUp.click();
        await wait(() => [...panel.querySelectorAll('button')]
          .some((button) => button.textContent?.includes('Prüft Quellen')), 'follow-up started');
        const followUpAnswer = await wait(() => {
          const alert = panel.querySelector('[role="alert"]')?.textContent;
          if (alert) throw new Error('Local follow-up failed: ' + alert);
          return panel.querySelector('.team-wb-ai-answer');
        }, 'grounded local follow-up');
        const history = panel.querySelector('.team-wb-ai-history');
        if (!history?.textContent?.includes('What is the exact title') ||
          !history.textContent.includes('Shared product direction') ||
          !followUpAnswer.textContent?.includes('Shared product direction') ||
          !followUpAnswer.textContent?.includes('Revision'))
          throw new Error('Local follow-up lost its saved source or previous local turn.');
        followUpAnswer.querySelector('.team-wb-ai-share summary')?.click();
        const share = [...followUpAnswer.querySelectorAll('button')]
          .find((button) => button.textContent?.includes('Als meinen Entwurf teilen'));
        if (!(share instanceof HTMLButtonElement) || share.disabled)
          throw new Error('Grounded answer has no explicit human Share action.');
        return true;
      })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
      if (aiSuccess && typeof aiSuccess === 'object' && 'smokeError' in aiSuccess)
        throw new Error(String(aiSuccess.smokeError));
      if ((await guest.listProjectMessages({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId,
        projectId: project.id })).length !== beforeAiMessages || store.snapshot(project.id).cards.length !== beforeAiCards)
        throw new Error('A local model answer or follow-up posted a team message or changed a card before Share.');
      const aiShared = await window.webContents.executeJavaScript(`(async () => {
        const panel = document.querySelector('.team-wb-ai-discussion');
        const share = [...(panel?.querySelectorAll('button') ?? [])]
          .find((button) => button.textContent?.includes('Als meinen Entwurf teilen'));
        if (!(share instanceof HTMLButtonElement) || share.disabled)
          throw new Error('Explicit AI draft Share is unavailable.');
        if (!share.checkVisibility()) throw new Error('Share did not open for review.');
        share.click();
        for (let attempt = 0; attempt < 160; attempt += 1) {
          const error = panel?.querySelector('[role="alert"]')?.textContent;
          if (error) throw new Error('AI draft Share failed: ' + error);
          if (panel?.querySelector('.team-wb-ai-notice')?.textContent?.includes('Im Teamgespräch')) return true;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Human Share did not show a visible confirmation.');
      })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
      if (aiShared && typeof aiShared === 'object' && 'smokeError' in aiShared)
        throw new Error(String(aiShared.smokeError));
      const aiMessages = await guest.listProjectMessages({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId, projectId: project.id });
      const shared = aiMessages.find((message) => message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX));
      if (aiMessages.length !== beforeAiMessages + 1 || !shared || shared.authorName !== 'Owner' ||
        !shared.body.includes('Shared product direction') || store.snapshot(project.id).cards.length !== beforeAiCards ||
        store.activeSessionForProject(project.id))
        throw new Error('Explicit human AI draft Share did not preserve team author, source, cards and agent state.');
      const visible = await window.webContents.executeJavaScript(`(async () => {
        ${selectTeamArea('discussion')}
        for (let attempt = 0; attempt < 160; attempt += 1) {
          if ([...document.querySelectorAll('.team-discussion-messages li')]
            .some((message) => message.textContent?.includes('AI-Entwurf') &&
              message.textContent?.includes('Shared product direction') &&
              message.querySelector('.team-discussion-meta strong')?.textContent === 'Du')) {
            ${selectTeamArea('whiteboard')}
            return true;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Shared AI draft was not visible with the human author in Teamgespräch.');
      })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
      if (visible && typeof visible === 'object' && 'smokeError' in visible)
        throw new Error(String(visible.smokeError));
    }
    await window.webContents.executeJavaScript(`(async () => {
      document.querySelector('.project-chat-host .project-chat-close')?.click();
      let node;
      for (let attempt = 0; attempt < 160; attempt += 1) {
        node = [...document.querySelectorAll('.team-wb-node')]
          .find((item) => item.textContent?.includes('Shared product direction'));
        if (node) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!(node instanceof HTMLElement)) throw new Error('Promotion source is not visible after Whiteboard reopened.');
      node.click();
      let selection;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        selection = document.querySelector('.team-wb-promotion label:nth-of-type(2) select');
        if (selection) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!(selection instanceof HTMLSelectElement)) throw new Error('Owner promotion control is missing.');
      const target = [...selection.options].find((option) => option.value);
      if (!target) throw new Error('No target column is available for promotion.');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (!setter) throw new Error('Promotion selector is unavailable.');
      setter.call(selection, target.value); selection.dispatchEvent(new Event('change', { bubbles: true }));
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const preview = document.querySelector('.team-wb-preview-button');
        if (preview instanceof HTMLButtonElement && !preview.disabled) { preview.click(); break; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const confirm = [...document.querySelectorAll('.team-wb-promotion-preview button')]
          .find((button) => button.textContent?.includes('Als Karte übernehmen'));
        if (confirm instanceof HTMLButtonElement && !confirm.disabled) { confirm.click(); return true; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Explicit promotion preview did not become available.');
    })()`);
    let promotedCardId = '';
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const board = store.snapshot(project.id);
      const promoted = board.cards.find((card) => card.title === 'Shared product direction');
      if (promoted) {
        promotedCardId = promoted.id;
        const linked = await window.webContents.executeJavaScript(`window.studio.teamWhiteboard({ workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} })`);
        if (!linked.nodes.some((node: { id: string; planState: string; reference: { kind: string; cardId: string } | null }) =>
          node.id === firstNodeId && node.planState === 'accepted' && node.reference?.kind === 'card' && node.reference.cardId === promoted.id))
          throw new Error('Promoted task is not linked to the accepted Whiteboard node.');
        if (store.activeSessionForProject(project.id)) throw new Error('Whiteboard promotion started an agent.');
        break;
      }
      if (attempt === 99) throw new Error('Confirmed Whiteboard promotion did not create the task.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await window.webContents.executeJavaScript(`(async () => {
      ${selectTeamArea('cards')}
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const card = document.getElementById('board-card-' + ${JSON.stringify(promotedCardId)});
        if (card instanceof HTMLButtonElement && card.checkVisibility() &&
          card.textContent?.includes('Shared product direction')) { card.click(); break; }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const link = document.querySelector('.card-drawer .card-overview-whiteboard-link button');
        if (link instanceof HTMLButtonElement && link.textContent?.includes('Planbox öffnen')) {
          link.click();
          for (let ready = 0; ready < 120; ready += 1) {
            const inspector = document.querySelector('.team-wb-inspector');
            if (inspector?.textContent?.includes('Verknüpfte Aufgabe') &&
              inspector.querySelector('input')?.value === 'Shared product direction') return true;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error('Linked plan box was not selected after card navigation.');
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Card-to-Whiteboard plan link is missing for card ${promotedCardId}.');
    })()`);
    const targetColumnId = store.snapshot(project.id).columns[0]?.id;
    if (!targetColumnId) throw new Error('Team plan request has no target column.');
    const requestPreview = await guest.previewPlanRequest({ workspaceId: result.workspaceId,
      projectId: project.id, nodeId: secondNodeId, targetColumnId });
    const planRequest = await guest.submitPlanRequest({ workspaceId: result.workspaceId, projectId: project.id,
      nodeId: secondNodeId, targetColumnId, sourceRevision: requestPreview.sourceRevision,
      previewToken: requestPreview.previewToken, mutationId: randomUUID() });
    if (planRequest.request.status !== 'pending' || store.snapshot(project.id).cards.some((card) => card.title === 'Review the sketch together'))
      throw new Error('Member proposal created a card without admin approval.');
    await window.webContents.executeJavaScript(`(async () => {
      ${selectTeamArea('reviews')}
      let requested = false;
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const item = document.getElementById(${JSON.stringify(`team-plan-request-${planRequest.request.id}`)});
        if (item && !requested) {
          const entry = [...document.querySelectorAll('.team-manager-decisions li')].find(row =>
            row.querySelector('strong')?.textContent?.includes('Review the sketch together'));
          const review = entry?.querySelector('.team-manager-decision-actions button');
          if (review?.checkVisibility()) { review.click(); requested = true; }
        }
        if (requested && item?.checkVisibility() && item.textContent?.includes('Review the sketch together')) {
          if (document.activeElement !== item || item.querySelector('.team-plan-decision[open]'))
            throw new Error('Review must focus the request without opening its approval controls.');
          const summary = item.querySelector('.team-plan-decision summary');
          if (!(summary instanceof HTMLElement)) throw new Error('Admin decision preview is missing.');
          summary.click();
          for (let ready = 0; ready < 40; ready += 1) {
            const approve = item.querySelector('.team-plan-decision-actions button');
            if (approve instanceof HTMLButtonElement && !approve.disabled) { approve.click(); return true; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error('Explicit admin approval action is unavailable.');
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Guest plan request did not reach the visible owner inbox.');
    })()`);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const approved = store.snapshot(project.id).cards.find((card) => card.title === 'Review the sketch together');
      if (approved) {
        const returned = await guest.listPlanRequests({ workspaceId: result.workspaceId, projectId: project.id });
        if (!returned.some((request) => request.id === planRequest.request.id && request.status === 'approved' && request.cardId === approved.id))
          throw new Error('Member cannot see the approved request and its exact card.');
        if (store.activeSessionForProject(project.id)) throw new Error('Admin plan approval started an agent.');
        break;
      }
      if (attempt === 99) throw new Error('Admin plan approval did not create the requested task.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // A member links a second shared sketch to an already accepted task. The
    // owner's visible inbox must show the fresh host preview before approval.
    const existing = store.snapshot(project.id).cards.find((card) => card.title === 'Shared product direction');
    if (!existing) throw new Error('Existing Board task for link smoke is missing.');
    store.updateCard({ id: existing.id, description: 'Canonical card brief remains separate' });
    const cardCountBeforeLink = store.snapshot(project.id).cards.length;
    const linkNode = await guest.mutateWhiteboard({ workspaceId: result.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Link existing Board task',
        description: 'Separate Whiteboard plan text', x: 520, y: 240, shape: 'card' } });
    if (!linkNode.node || linkNode.node.planState !== 'draft') throw new Error('Member link source was not saved as a draft.');
    const linkChoice = { workspaceId: result.workspaceId, projectId: project.id,
      nodeId: linkNode.node.id, targetColumnId: existing.columnId, existingCardId: existing.id };
    const linkPreview = await guest.previewPlanRequest(linkChoice);
    if (linkPreview.mode !== 'link' || linkPreview.cardId !== existing.id ||
      linkPreview.cardTitle !== existing.title || linkPreview.columnName !== store.column(existing.columnId).name ||
      JSON.stringify(linkPreview).includes('Canonical card brief remains separate'))
      throw new Error('Member link preview did not preserve the shared card projection.');
    const linkRequest = await guest.submitPlanRequest({ ...linkChoice,
      sourceRevision: linkPreview.sourceRevision, previewToken: linkPreview.previewToken,
      mutationId: randomUUID() });
    if (linkRequest.request.status !== 'pending' || store.snapshot(project.id).cards.length !== cardCountBeforeLink)
      throw new Error('Member link request changed the Board before approval.');
    await window.webContents.executeJavaScript(`(async () => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const item = document.getElementById(${JSON.stringify(`team-plan-request-${linkRequest.request.id}`)});
        const group = item?.closest('.team-request-group > details:not([open])')?.querySelector(':scope > summary');
        if (group?.checkVisibility()) group.click();
        if (item?.checkVisibility() && item.textContent?.includes(${JSON.stringify(existing.id.slice(0, 8))})) {
          const summary = item.querySelector('.team-plan-decision summary');
          if (!(summary instanceof HTMLElement)) throw new Error('Link approval preview is missing.');
          summary.click();
          for (let ready = 0; ready < 80; ready += 1) {
            const reviewed = item.querySelector('.team-plan-link-review');
            const approve = item.querySelector('.team-plan-decision-actions button');
            if (reviewed?.textContent?.includes('Frische Hostvorschau') &&
              reviewed.textContent.includes(${JSON.stringify(existing.id.slice(0, 8))}) &&
              approve instanceof HTMLButtonElement && !approve.disabled) { approve.click(); return true; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error('Fresh existing-card host preview did not enable explicit approval.');
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Member existing-card request did not reach the owner inbox.');
    })()`);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const requests = await guest.listPlanRequests({ workspaceId: result.workspaceId, projectId: project.id });
      if (requests.some((request) => request.id === linkRequest.request.id &&
        request.status === 'approved' && request.cardId === existing.id)) break;
      if (attempt === 99) throw new Error('Admin did not approve the existing-card link.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const linkedBoard = store.snapshot(project.id);
    const linkedNode = (await guest.whiteboard({ workspaceId: result.workspaceId, projectId: project.id }))
      .nodes.find((node) => node.id === linkNode.node!.id);
    if (linkedBoard.cards.length !== cardCountBeforeLink ||
      linkedBoard.cards.find((card) => card.id === existing.id)?.description !== 'Canonical card brief remains separate' ||
      linkedNode?.reference?.kind !== 'card' || linkedNode.reference.cardId !== existing.id ||
      linkedNode.description !== 'Separate Whiteboard plan text' || store.activeSessionForProject(project.id))
      throw new Error('Existing-card link changed task identity, card text, card count or agent state.');
  }
  // A second synthetic plan crosses the new two-box boundary: the member's
  // immutable preview reaches the visible owner inbox before any cards exist.
  {
    const source = await guest.mutateWhiteboard({ workspaceId: result.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Bundle account access',
        description: 'Check the account boundary.', x: 130, y: 370, shape: 'card' } });
    const target = await guest.mutateWhiteboard({ workspaceId: result.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Bundle profile view',
        description: 'Show the saved display name.', x: 460, y: 370, shape: 'step' } });
    if (!source.node || !target.node) throw new Error('Synthetic bundle nodes were not saved.');
    const connection = await guest.mutateWhiteboard({ workspaceId: result.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'create-edge', sourceId: source.node.id,
        targetId: target.node.id, label: 'Profile needs account data' } });
    if (!connection.edge) throw new Error('Synthetic bundle connection was not saved.');
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const selection = { sourceNodeId: source.node.id, targetNodeId: target.node.id,
      edgeId: connection.edge.id, sourceColumnId: columnId, targetColumnId: columnId,
      dependency: 'source-before-target' as const };
    const preview = await guest.previewTeamPlanBundle({ workspaceId: result.workspaceId, projectId: project.id,
      ...selection });
    if (preview.source.title !== 'Bundle account access' || preview.target.title !== 'Bundle profile view' ||
      preview.edge.label !== 'Profile needs account data' || !preview.previewToken)
      throw new Error('Synthetic bundle preview did not preserve exact sources and connection.');
    const submitted = await guest.submitTeamPlanBundle({ workspaceId: result.workspaceId, projectId: project.id,
      ...selection, previewToken: preview.previewToken, mutationId: randomUUID() });
    if (submitted.request.status !== 'pending' || store.snapshot(project.id).cards.some((item) =>
      item.title === 'Bundle account access' || item.title === 'Bundle profile view'))
      throw new Error('Bundle proposal created cards before admin review.');
    await window.webContents.executeJavaScript(`(async () => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const item = document.getElementById(${JSON.stringify(`team-plan-bundle-request-${submitted.request.id}`)});
        const group = item?.closest('.team-request-group > details:not([open])')?.querySelector(':scope > summary');
        if (group?.checkVisibility()) group.click();
        if (item?.checkVisibility()) {
          const text = item.textContent ?? '';
          if (!text.includes('Bundle account access') || !text.includes('Bundle profile view') ||
            !text.includes('Check the account boundary.') || !text.includes('Show the saved display name.') ||
            !text.includes('Profile needs account data') || !text.includes('zuerst'))
            throw new Error('Visible bundle review omitted a source, description, edge label or dependency.');
          const approve = [...item.querySelectorAll('button')].find((button) => button.textContent === 'Plan übernehmen');
          if (!(approve instanceof HTMLButtonElement) || approve.disabled) throw new Error('Bundle admin approval is unavailable.');
          approve.click(); return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Bundle proposal did not reach the visible admin inbox.');
    })()`);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const approved = await guest.listTeamPlanBundles({ workspaceId: result.workspaceId, projectId: project.id });
      const entry = approved.find((item) => item.id === submitted.request.id);
      if (entry?.status === 'approved') {
        if (!entry.sourceCardId || !entry.targetCardId || !store.card(entry.sourceCardId) || !store.card(entry.targetCardId))
          throw new Error('Approved bundle did not link two real cards.');
        if (store.activeSessionForProject(project.id)) throw new Error('Bundle approval started an agent.');
        break;
      }
      if (attempt === 99) throw new Error('Visible admin action did not approve the bundle.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  // Human team discussion must flow through the visible composer and the same
  // authenticated project that the second member reads and replies to.
  const ownerMessage = 'Review the first team plan together.';
  const guestMessage = 'Guest confirms the plan can be discussed here.';
  const ownerPosted = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Team discussion smoke timed out: ' + label);
    };
    ${selectTeamArea('discussion')}
    const compose = await wait(() => {
      const area = document.querySelector('.team-project-discussion');
      return area?.parentElement?.hidden ? null : area?.querySelector('textarea');
    }, 'visible discussion composer');
    if (!(compose instanceof HTMLTextAreaElement)) throw new Error('Team discussion composer is missing.');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Team discussion input setter is unavailable.');
    setter.call(compose, ${JSON.stringify(ownerMessage)});
    compose.dispatchEvent(new Event('input', { bubbles: true }));
    const send = await wait(() => {
      const button = document.querySelector('.team-discussion-compose button[type="submit"]');
      return button instanceof HTMLButtonElement && !button.disabled ? button : null;
    }, 'enabled discussion send');
    send.click();
    await wait(() => [...document.querySelectorAll('.team-discussion-messages li')]
      .some((item) => item.textContent?.includes(${JSON.stringify(ownerMessage)})), 'owner message in discussion');
    return true;
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (ownerPosted && typeof ownerPosted === 'object' && 'smokeError' in ownerPosted)
    throw new Error(String(ownerPosted.smokeError));
  const ownerSavedMessage = (await guest.listProjectMessages({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId, projectId: project.id }))
    .find((message) => message.body === ownerMessage);
  if (!ownerSavedMessage || ownerSavedMessage.authorName !== 'Owner')
    throw new Error('The visible owner message did not reach the joined member.');
  const guestPosted = await guest.postProjectMessage({ workspaceId: result.workspaceId, expectedMemberId: joined.memberId, projectId: project.id,
    mutationId: randomUUID(), body: guestMessage });
  if (guestPosted.repeated || guestPosted.message.authorId !== joined.memberId)
    throw new Error('The joined member could not post its own team discussion message.');
  const guestVisible = await window.webContents.executeJavaScript(`(async () => {
    for (let attempt = 0; attempt < 160; attempt += 1) {
      if ([...document.querySelectorAll('.team-discussion-messages li')]
        .some((item) => item.textContent?.includes(${JSON.stringify(guestMessage)}) &&
          item.textContent?.includes('Guest'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Guest reply did not reach the visible owner transcript.');
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (guestVisible && typeof guestVisible === 'object' && 'smokeError' in guestVisible)
    throw new Error(String(guestVisible.smokeError));
  const globalChat = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Global chat smoke timed out: ' + label);
    };
    const chat = 'dialog.project-chat-layer[open]';
    const close = document.querySelector(chat + ' .project-chat-close');
    if (!close?.checkVisibility()) throw new Error('The Team conversation did not open in the chat window.');
    close.click();
    await wait(() => !document.querySelector(chat), 'closed team conversation');
    const trigger = document.querySelector('.topbar-actions .project-chat-launcher');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('Global project chat button is missing.');
    trigger.click();
    const scope = (name) => [...document.querySelectorAll(chat + ' .project-chat-scope button')]
      .find((button) => button.textContent === name);
    const team = await wait(() => scope('Team'), 'Team scope');
    team.click();
    await wait(() => document.querySelector('.project-chat-host .team-project-discussion')?.textContent
      ?.includes(${JSON.stringify(ownerMessage)}), 'shared team transcript in global chat');
    const privateTab = scope('Manager');
    if (!(privateTab instanceof HTMLButtonElement)) throw new Error('Private scope is missing.');
    privateTab.click();
    const privateView = await wait(() => document.querySelector('.project-chat-host > div:not([hidden]) .project-chat'),
      'private chat view');
    if (privateView.textContent?.includes(${JSON.stringify(ownerMessage)}))
      throw new Error('A team message leaked into private project chat.');
    document.querySelector('.project-chat-close')?.click();
    await wait(() => !document.querySelector(chat), 'closed private conversation');
    // Reopen the same window and wait for an authenticated read before
    // disconnecting the coordinator to exercise an interrupted send.
    ${selectTeamArea('discussion')}
    await wait(() => {
      const field = document.querySelector(chat + ' #team-discussion-body');
      return document.querySelectorAll('#team-discussion-body').length === 1 &&
        field instanceof HTMLTextAreaElement && !field.disabled && field.getClientRects().length > 0;
    }, 'one authenticated team composer in the reopened dialog');
    return true;
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (globalChat && typeof globalChat === 'object' && 'smokeError' in globalChat)
    throw new Error(String(globalChat.smokeError));
  if (store.activeSessionForProject(project.id)) throw new Error('Human team discussion started an agent.');
  // The real renderer must expose a protected, unconfirmed Whiteboard edit after
  // its coordinator disappears, then retry it only when the member asks.
  const offlineWhiteboardMutationId = randomUUID();
  const offlineWhiteboardTitle = 'Offline Whiteboard recovery note';
  await host.close();
  const offlineMessage = 'Keep this message for an explicit retry.';
  const offlineMessageMutationId = await window.webContents.executeJavaScript(`(async () => {
    const area = document.querySelector('.team-project-discussion');
    const textarea = area?.querySelector('textarea');
    if (!(textarea instanceof HTMLTextAreaElement) || area?.parentElement?.hidden)
      throw new Error('The visible team discussion composer is unavailable before the outage send.');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setter) throw new Error('The team discussion input setter is unavailable.');
    setter.call(textarea, ${JSON.stringify(offlineMessage)});
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const send = area.querySelector('.team-discussion-compose button[type="submit"]');
      if (send instanceof HTMLButtonElement && !send.disabled) { send.click(); break; }
      if (attempt === 119) throw new Error('Offline send was never enabled after the authenticated read.');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pending = await window.studio.pendingTeamProjectMessages({
        expectedMemberId: ${JSON.stringify(firstRoster.find(member => member.role === 'owner')!.id)},
        workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} });
      if (pending.length === 1 && pending[0].body === ${JSON.stringify(offlineMessage)})
        return pending[0].mutationId;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The offline team message was not sealed before the network attempt.');
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (offlineMessageMutationId && typeof offlineMessageMutationId === 'object' && 'smokeError' in offlineMessageMutationId)
    throw new Error(String(offlineMessageMutationId.smokeError));
  if (typeof offlineMessageMutationId !== 'string') throw new Error('Missing pending team message ID.');
  if ((store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages WHERE project_id = ? AND body = ?')
    .get(project.id, offlineMessage) as { count: number }).count !== 0)
    throw new Error('Offline team message reached the stopped coordinator.');
  const offlineWhiteboardError = await window.webContents.executeJavaScript(`window.studio.mutateTeamWhiteboard({
    workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    mutationId: ${JSON.stringify(offlineWhiteboardMutationId)},
    operation: { kind: 'create-node', shape: 'note', title: ${JSON.stringify(offlineWhiteboardTitle)}, x: 580, y: 250 }
  }).then(() => '', (error) => String(error))`) as string;
  if (!offlineWhiteboardError) throw new Error('The offline Whiteboard mutation unexpectedly reached the coordinator.');
  const queuedWhiteboard = await window.webContents.executeJavaScript(`window.studio.pendingTeamWhiteboardMutations({
    workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} })`) as
    Array<{ mutationId: string; state: string; operation: { title?: string } }>;
  if (queuedWhiteboard.length !== 1 || queuedWhiteboard[0]?.mutationId !== offlineWhiteboardMutationId ||
    queuedWhiteboard[0]?.operation.title !== offlineWhiteboardTitle || queuedWhiteboard[0]?.state !== 'uncertain') {
    throw new Error('The offline Whiteboard edit was not retained with its original mutation ID.');
  }
  if (await host.resumeSavedHost() !== result.coordinatorUrl)
    throw new Error('Whiteboard recovery restarted the coordinator on a different address.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const visiblePending = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Whiteboard outbox smoke timed out: ' + label);
    };
    const projectSwitch = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger'),
      'project switcher after reload');
    projectSwitch.click();
    const originalProject = await wait(() => [...document.querySelectorAll('.project-switcher-project button')]
      .find((button) => button.querySelectorAll('span')[1]?.textContent?.trim() === ${JSON.stringify(projectName)}), 'original project option');
    originalProject.click();
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-name')
      ?.textContent?.trim() === ${JSON.stringify(projectName)}, 'selected project after reload');
    ${selectTeamArea('whiteboard')}
    // Reconnected and current, so only the open change is named. An interrupted or outdated board would add its own part.
    await wait(() => document.querySelector('.team-wb-connection')?.textContent?.trim() === 'Ausstehend: 1', 'live Whiteboard with one open change');
    let row;
    try {
      row = await wait(() => [...document.querySelectorAll('.team-wb-outbox li')]
        .find((item) => item.textContent?.includes(${JSON.stringify(offlineWhiteboardTitle)})), 'persisted pending operation');
    } catch (error) {
      const pending = await window.studio.pendingTeamWhiteboardMutations({
        workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} });
      throw new Error(String(error) + '; pending=' + JSON.stringify(pending.map((item) => ({
        id: item.mutationId, state: item.state, title: item.operation.title
      }))) + '; canvas=' + document.querySelector('.team-shared-whiteboard')?.textContent?.slice(0, 700));
    }
    if (!row.textContent?.includes('Antwort unklar')) throw new Error('The pending Whiteboard status is not visible.');
    return true;
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (visiblePending && typeof visiblePending === 'object' && 'smokeError' in visiblePending)
    throw new Error(String(visiblePending.smokeError));
  // One live poll after reconnect must not replay a Whiteboard change silently.
  await new Promise((resolve) => setTimeout(resolve, 5_300));
  if ((await guest.whiteboard({ workspaceId: result.workspaceId, projectId: project.id })).nodes
    .some((node) => node.title === offlineWhiteboardTitle))
    throw new Error('The outbox replayed the Whiteboard edit without explicit user action.');
  const retryPending = await window.webContents.executeJavaScript(`(async () => {
    const row = [...document.querySelectorAll('.team-wb-outbox li')]
      .find((item) => item.textContent?.includes(${JSON.stringify(offlineWhiteboardTitle)}));
    const retry = [...(row?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent?.includes('Erneut senden'));
    if (!(retry instanceof HTMLButtonElement) || retry.disabled)
      throw new Error('The manual Whiteboard retry is unavailable.');
    retry.click();
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pending = await window.studio.pendingTeamWhiteboardMutations({
        workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} });
      if (!pending.length && [...document.querySelectorAll('.team-wb-node')]
        .some((node) => node.textContent?.includes(${JSON.stringify(offlineWhiteboardTitle)}))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The manual Whiteboard retry did not reach the visible canvas.');
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (retryPending && typeof retryPending === 'object' && 'smokeError' in retryPending)
    throw new Error(String(retryPending.smokeError));
  if ((await guest.whiteboard({ workspaceId: result.workspaceId, projectId: project.id })).nodes
    .filter((node) => node.title === offlineWhiteboardTitle).length !== 1)
    throw new Error('Manual Whiteboard retry did not create exactly one host node.');
  const persistedDiscussion = await window.webContents.executeJavaScript(`(async () => {
    ${selectTeamArea('discussion')}
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const area = document.querySelector('.team-project-discussion');
      const transcript = area?.querySelector('.team-discussion-messages');
      const pending = area?.querySelector('.team-discussion-pending');
      const pendingBody = area?.querySelector('textarea')?.value;
      if (!area?.parentElement?.hidden && transcript?.textContent?.includes(${JSON.stringify(ownerMessage)}) &&
        transcript.textContent.includes(${JSON.stringify(guestMessage)}) &&
        pending && pendingBody === ${JSON.stringify(offlineMessage)}) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The two-member discussion was not restored after renderer reload.');
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (persistedDiscussion && typeof persistedDiscussion === 'object' && 'smokeError' in persistedDiscussion)
    throw new Error(String(persistedDiscussion.smokeError));
  if ((store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages WHERE project_id = ? AND body = ?')
    .get(project.id, offlineMessage) as { count: number }).count !== 0)
    throw new Error('Reload silently replayed an uncertain team message.');
  const messageRetried = await window.webContents.executeJavaScript(`(async () => {
    const retry = [...document.querySelectorAll('.team-discussion-pending button')]
      .find((button) => button.textContent?.includes('erneut senden'));
    if (!(retry instanceof HTMLButtonElement) || retry.disabled)
      throw new Error('The pending team message has no manual retry.');
    retry.click();
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const pending = await window.studio.pendingTeamProjectMessages({
        expectedMemberId: ${JSON.stringify(firstRoster.find(member => member.role === 'owner')!.id)},
        workspaceId: ${JSON.stringify(result.workspaceId)}, projectId: ${JSON.stringify(project.id)} });
      const transcript = document.querySelector('.team-discussion-messages');
      if (!pending.length && transcript?.textContent?.includes(${JSON.stringify(offlineMessage)})) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The manual team message retry did not finish.');
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (messageRetried && typeof messageRetried === 'object' && 'smokeError' in messageRetried)
    throw new Error(String(messageRetried.smokeError));
  if ((store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages WHERE project_id = ? AND mutation_id = ?')
    .get(project.id, offlineMessageMutationId) as { count: number }).count !== 1)
    throw new Error('The manual team message retry did not create exactly one host row.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const hidden = await window.webContents.executeJavaScript(`document.body.textContent.includes(${JSON.stringify(result.code)})`);
  if (hidden) throw new Error('A one-time invitation remained visible after reload.');
  const connections = await window.webContents.executeJavaScript('window.studio.teamConnections()') as Array<{ workspaceId: string }>;
  if (!connections.some((item) => item.workspaceId === result.workspaceId)) throw new Error('Encrypted owner connection was not retained.');
  // Reserve only: this creates a coordinator event without claiming a local process or
  // manufacturing a 15-minute device checkpoint. Stage only the synthetic source file.
  execFileSync('git', ['init', '-q', projectPath], { windowsHide: true });
  execFileSync('git', ['-C', projectPath, 'add', '--', 'src/widget.ts'], { windowsHide: true });
  execFileSync('git', ['-C', projectPath, '-c', 'user.name=Branchloom Smoke',
    '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic manager link source'],
  { windowsHide: true });
  await host.setCapabilityGrant(project.id, joined.memberId, 'start_agent', true);
  const revision = store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(card.id) as { revision: number };
  const deviceId = randomUUID();
  const reservation = await guest.reserveMemberRun({ workspaceId: result.workspaceId,
    projectId: project.id, cardId: card.id, deviceId, expectedRevision: revision.revision,
    mutationId: randomUUID() });
  if (reservation.repeated || reservation.run.state !== 'reserved')
    throw new Error('Synthetic manager run was not newly reserved.');
  try {
    const visibleRunLink = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (predicate, label) => {
        for (let attempt = 0; attempt < 160; attempt += 1) {
          const value = predicate(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Manager run link smoke timed out: ' + label);
      };
      const select = await wait(() => document.querySelector('#project-select'), 'project selector');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(select, ${JSON.stringify(project.id)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
      ${selectTeamArea('manager')}
      const link = await wait(() => [...document.querySelectorAll('.team-active-member-runs .team-active-run-identity button')]
        .find((button) => button.checkVisibility() && button.textContent === ${JSON.stringify(`Lauf ${reservation.run.id.slice(0, 8)} öffnen`)}),
        'reserved run link');
      if (!link.closest('li')?.textContent?.includes('Start reserviert'))
        throw new Error('Manager run link lacks its truthful reserved state.');
      link.click();
      await wait(() => document.querySelector('dialog.project-chat-layer[open] .team-project-discussion')?.checkVisibility(),
        'selected discussion in the project chat window');
      const topic = await wait(() => document.querySelector('.team-discussion-topic select')?.value
        === ${JSON.stringify(card.id)} ? document.querySelector('.team-discussion-topic select') : null, 'exact card topic');
      const sources = await wait(() => {
        const section = document.querySelector('.team-discussion-run-updates');
        const list = section?.querySelector('[aria-label="Quellereignisse dieses Laufs"]');
        return section?.querySelector('.team-discussion-run-heading strong')?.textContent
          === ${JSON.stringify(`Lauf ${reservation.run.id.slice(0, 8)}`)} && list?.querySelector('li') ? list : null;
      }, 'run-filtered source list');
      const page = await window.studio.teamCardRunEvents({ workspaceId: ${JSON.stringify(result.workspaceId)},
        projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)},
        runId: ${JSON.stringify(reservation.run.id)} });
      if (page.events.length !== 1 || page.events[0].runId !== ${JSON.stringify(reservation.run.id)} ||
        page.events[0].kind !== 'reserved' || sources.querySelectorAll('li').length !== 1 ||
        !sources.textContent?.includes('Quelle #' + page.events[0].sequence))
        throw new Error('Visible run source does not match the exact coordinator run event.');
      return { topic: topic.value, runId: page.events[0].runId, source: page.events[0].sequence };
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if (visibleRunLink && typeof visibleRunLink === 'object' && 'smokeError' in visibleRunLink)
      throw new Error(String(visibleRunLink.smokeError));
    if ((store.db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE card_id = ?')
      .get(card.id) as { count: number }).count !== 0 ||
      (store.db.prepare('SELECT COUNT(*) AS count FROM team_member_run_checkpoints WHERE run_id = ?')
        .get(reservation.run.id) as { count: number }).count !== 0)
      throw new Error('A reservation must not invent a local process or a device checkpoint.');
  } finally {
    await guest.cancelMemberRun({ workspaceId: result.workspaceId, projectId: project.id,
      runId: reservation.run.id, deviceId });
  }
  const calendarSource = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt += 1) {
        const value = predicate(); if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Manager calendar source smoke timed out: ' + label);
    };
    const title = 'Synthetic manager calendar source';
    const startsAt = new Date(Date.now() + 36 * 60 * 60_000).toISOString();
    const saved = await window.studio.saveTeamCalendarEvent({ workspaceId: ${JSON.stringify(result.workspaceId)},
      expectedMemberId: ${JSON.stringify(ownerConnection.memberId)},
      projectId: ${JSON.stringify(project.id)}, eventId: null, expectedRevision: 0,
      mutationId: crypto.randomUUID(), kind: 'review', title, startsAt,
      endsAt: new Date(Date.parse(startsAt) + 60 * 60_000).toISOString(), timeZone: 'UTC',
      agenda: 'Review the synthetic plan', participantIds: [], cardId: null, cancelled: false });
    if (saved.event.title !== title || saved.event.startsAt !== startsAt)
      throw new Error('Synthetic manager calendar event was not saved.');
    ${selectTeamArea('manager')}
    const request = await wait(() => [...document.querySelectorAll('.team-manager-calendar button')]
      .find((button) => button.checkVisibility() && button.textContent === 'Kalenderausblick abrufen'), 'calendar request');
    request.click();
    const link = await wait(() => [...document.querySelectorAll('.team-manager-calendar-outlook button')]
      .find((button) => button.textContent?.includes(title)), 'source-bound calendar link');
    link.click();
    await wait(() => document.querySelector('nav[aria-label="Hauptnavigation"] [aria-current="page"] .nav-label')?.textContent
      === 'Kalender', 'calendar route');
    await wait(() => document.querySelector('.team-calendar-detail input[maxlength="160"]')?.value === title &&
      document.querySelector('.team-calendar')?.textContent?.includes('Verknüpften Termin geöffnet.'),
      'exact calendar detail');
    const current = await window.studio.teamCalendarEvents({ workspaceId: ${JSON.stringify(result.workspaceId)},
      projectId: ${JSON.stringify(project.id)}, expectedMemberId: ${JSON.stringify(ownerConnection.memberId)} });
    if (!current.events.some((event) => event.id === saved.event.id && event.startsAt === startsAt))
      throw new Error('Visible manager calendar source is not the saved coordinator event.');
    return { eventId: saved.event.id, startsAt };
  })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
  if (calendarSource && typeof calendarSource === 'object' && 'smokeError' in calendarSource)
    throw new Error(String(calendarSource.smokeError));
  if (process.env.BRANCHLOOM_REAL_MEMBER_QUARTER_HOUR_UI === '1')
    await runRealQuarterHourMemberUiSmoke(window, store, projectPath, guest,
      result.workspaceId, project.id, card.id);
  await runTeamMemberIntegrationVisibleSmoke(window, store, projectPath, host, result.workspaceId, joined.memberId);
}

/** Manual opt-in proof: actual elapsed worker heartbeats, then the exact visible G# source. */
async function runRealQuarterHourMemberUiSmoke(window: BrowserWindow, store: StudioStore,
  projectPath: string, guest: TeamRemoteClient, workspaceId: string, projectId: string, cardId: string): Promise<void> {
  const memberPath = join(projectPath, '..', `s05-member-${randomUUID()}`);
  const worktreeBase = join(projectPath, '..', `s05-member-worktrees-${randomUUID()}`);
  const startedFile = join(projectPath, '..', `s05-cli-started-${randomUUID()}`);
  const releaseFile = join(projectPath, '..', `s05-cli-release-${randomUUID()}`);
  const script = join(projectPath, '..', `s05-cli-${randomUUID()}.cjs`);
  const nodeExecutable = execFileSync('where.exe', ['node'], { windowsHide: true,
    encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  if (!nodeExecutable) throw new Error('Node CLI unavailable for the manual real-time member smoke.');
  execFileSync('git', ['clone', '-q', projectPath, memberPath], { windowsHide: true });
  writeFileSync(script, `const fs = require('node:fs');
    fs.writeFileSync(${JSON.stringify(startedFile)}, 'started');
    const deadline = Date.now() + 17 * 60_000;
    const timer = setInterval(() => {
      if (Date.now() >= deadline) { clearInterval(timer); process.exitCode = 124; return; }
      if (!fs.existsSync(${JSON.stringify(releaseFile)})) return;
      fs.writeFileSync('synthetic-result.txt', 'done'); clearInterval(timer);
    }, 100);`);
  const revision = store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
    .get(cardId) as { revision: number };
  const remote: TeamMemberRunRemote = {
    reserveMemberRun: (input) => guest.reserveMemberRun(input),
    claimMemberRun: (input) => guest.claimMemberRun(input),
    reportMemberRun: (input) => guest.reportMemberRun(input),
    cancelMemberRun: (input) => guest.cancelMemberRun(input),
  };
  const pending = runTeamMemberWorker({ remote, workspaceId, projectId, cardId,
    expectedRevision: revision.revision, mutationId: randomUUID(), deviceId: randomUUID(),
    checkoutPath: memberPath, worktreeBase,
    agent: { id: randomUUID(), name: 'Synthetic long-running CLI', kind: 'custom',
      command: nodeExecutable, args: [script, '{prompt}'], model: null, enabled: true } });
  // Keep an early worker failure handled while the visible startup probe is pending.
  void pending.catch(() => undefined);
  const wait = async <T>(probe: () => Promise<T | null>, label: string, timeoutMs: number): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await probe();
      if (value !== null) return value;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error(`Real quarter-hour member UI smoke timed out: ${label}.`);
  };
  let visibleSourceConfirmed = false;
  try {
    const run = await wait(async () => {
      if (!existsSync(startedFile)) return null;
      const page = await window.webContents.executeJavaScript(`window.studio.teamActiveMemberRuns({
        workspaceId: ${JSON.stringify(workspaceId)}, projectId: ${JSON.stringify(projectId)} })`) as {
        runs: Array<{ runId: string; cardId: string; state: string }>
      };
      return page.runs.find((item) => item.cardId === cardId && item.state === 'running') ?? null;
    }, 'CLI started and owner received running report', 30_000);
    process.stdout.write('TEAM_REAL_QUARTER_HOUR_RUNNING_CONFIRMED\n');
    const source = await wait(async () => {
      const page = await guest.cardRunEvents({ workspaceId, projectId, cardId, runId: run.runId });
      return page.checkpoints?.find((item) => item.runId === run.runId) ?? null;
    }, 'authentic elapsed 15-minute checkpoint', 16 * 60_000);
    const rows = store.db.prepare('SELECT source_id AS sourceId FROM team_member_run_checkpoints WHERE run_id = ?')
      .all(run.runId) as Array<{ sourceId: number }>;
    if (rows.length !== 1 || rows[0]!.sourceId !== source.sourceId)
      throw new Error('Coordinator checkpoint was not exactly one durable source for this run.');
    const visible = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (probe, label) => {
        for (let attempt = 0; attempt < 160; attempt += 1) {
          const value = probe(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Real G# UI timed out: ' + label);
      };
      ${selectTeamArea('manager')}
      const details = await wait(() => document.querySelector('.team-active-run-checkpoints'), 'manager checkpoints');
      if (!details.checkVisibility()) throw new Error('Manager checkpoints are hidden.');
      if (!details.open) details.querySelector('summary').click();
      const row = await wait(() => [...details.querySelectorAll('li')]
        .find((item) => item.textContent?.includes(${JSON.stringify(`Quelle G#${source.sourceId}`)})), 'exact manager G# row');
      const link = [...row.querySelectorAll('button')].find((item) => item.textContent?.trim()
        === ${JSON.stringify(`Lauf ${run.runId.slice(0, 8)} öffnen`)});
      if (!link) throw new Error('Manager G# source has no exact run link.');
      link.click();
      await wait(() => document.querySelector('dialog.project-chat-layer[open] .team-project-discussion')?.checkVisibility(),
        'discussion navigation in the project chat window');
      await wait(() => document.querySelector('.team-discussion-topic select')?.value
        === ${JSON.stringify(cardId)}, 'exact card topic');
      const sourceRow = await wait(() => {
        const section = document.querySelector('.team-discussion-run-updates');
        const list = section?.querySelector('.team-discussion-run-checkpoints');
        return section?.querySelector('.team-discussion-run-heading strong')?.textContent
          === ${JSON.stringify(`Lauf ${run.runId.slice(0, 8)}`)} &&
          list?.textContent?.includes(${JSON.stringify(`Quelle G#${source.sourceId}`)}) ? list : null;
      }, 'exact run-scoped G# source');
      if (!sourceRow.textContent.includes('Keine unabhängige Prüfung des Prozesses'))
        throw new Error('Device source lacks its evidence limitation.');
      const latest = document.querySelector('.team-discussion-run-latest-checkpoint');
      if (!latest?.textContent?.includes(${JSON.stringify(`Quelle G#${source.sourceId}`)}) ||
        !latest.textContent.includes('Kein unabhängiger Prozess- oder Fortschrittsbeleg'))
        throw new Error('Latest run checkpoint notice is not visibly sourced.');
      if (!sourceRow.open) sourceRow.querySelector('summary')?.click();
      if (!sourceRow.open || ![...sourceRow.querySelectorAll('li')].some((item) =>
        item.textContent?.includes(${JSON.stringify(`Quelle G#${source.sourceId}`)})))
        throw new Error('Run-scoped G# source did not become visible.');
      return true;
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if (visible && typeof visible === 'object' && 'smokeError' in visible)
      throw new Error(String(visible.smokeError));
    const capture = process.env.BRANCHLOOM_REAL_MEMBER_UI_CAPTURE;
    if (capture) {
      window.showInactive();
      window.setSize(1440, 900);
      await window.webContents.executeJavaScript(`document.querySelector('.team-discussion-run-checkpoints')
        ?.scrollIntoView({ block: 'center' })`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      writeFileSync(capture, (await window.capturePage()).toPNG());
      window.hide();
    }
    visibleSourceConfirmed = true;
  } finally {
    writeFileSync(releaseFile, 'finish');
    if (!visibleSourceConfirmed) await pending.catch(() => undefined);
  }
  const completed = await pending;
  if (completed.state !== 'succeeded' || !completed.reportConfirmed ||
    !completed.changedPaths.includes('synthetic-result.txt'))
    throw new Error('Synthetic member CLI did not report a confirmed successful result.');
  process.stdout.write('TEAM_REAL_QUARTER_HOUR_UI_OK source=G#' +
    (store.db.prepare('SELECT source_id AS sourceId FROM team_member_run_checkpoints WHERE run_id = ?')
      .get(completed.runId) as { sourceId: number }).sourceId + '\n');
}
