import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { projectChangelog } from './changelog';
import { worktreeRepositoryKey } from './git-worktree';
import type { StudioStore } from './store';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function commit(cwd: string, contents: string): string {
  writeFileSync(join(cwd, 'flow.txt'), contents);
  git(cwd, ['add', '--', 'flow.txt']);
  git(cwd, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic changelog flow']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** An isolated renderer/IPC/Git acceptance for persisted changelog receipts. */
export async function runChangelogVisibleSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const repo = join(root, 'changelog-repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  const base = commit(repo, 'base\n');
  writeFileSync(join(repo, 'index.html'), '<!doctype html><meta charset="utf-8"><style>body{font:18px system-ui;margin:64px;color:#24262b}main{max-width:640px;border-top:4px solid #404654;padding-top:24px}</style><main><h1>Synthetisches Projektergebnis</h1><p>Diese Seite stammt aus einem geprüften Git-Commit.</p></main>');
  git(repo, ['add', '--', 'index.html']);
  git(repo, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic static entry']);
  const landed = commit(repo, 'landed\n');
  const project = store.createProject({ name: 'Changelog Smoke', path: repo });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Changelog evidence card' });
  store.moveCard({ id: card.id, columnId: store.snapshot(project.id).columns[1]!.id });
  store.setCardCompleted({ id: card.id, completed: true });
  const agent = store.saveAgent({ name: 'Synthetic changelog CLI', kind: 'custom', command: process.execPath,
    args: [], model: null, enabled: true });
  const session = store.createSession({ cardId: card.id, agentId: agent.id });
  store.appendOutput(session.id, 'SYNTHETIC_CHANGELOG_RUN');
  store.finishSession(session.id, 'exited', 0);
  const draftCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[4]!.id, title: 'Navigation draft card' });
  const draftBranch = `cards/smoke-${draftCard.id.slice(0, 8)}`;
  const draftPath = join(store.worktreeBase, project.id, draftCard.id);
  mkdirSync(join(store.worktreeBase, project.id), { recursive: true });
  git(repo, ['worktree', 'add', '-q', '-b', draftBranch, draftPath, landed]);
  const draftHead = commit(draftPath, 'draft navigation\n');
  store.saveCardWorktree({ cardId: draftCard.id, projectId: project.id, sourceRoot: repo, path: draftPath, branch: draftBranch });
  const draftSession = store.createSession({ cardId: draftCard.id, agentId: agent.id, worktreePath: draftPath });
  store.appendOutput(draftSession.id, 'SYNTHETIC_DRAFT_RUN');
  store.finishSession(draftSession.id, 'exited', 0);
  const fingerprint = 'f'.repeat(64);
  const now = new Date().toISOString();
  const item = store.db.prepare(`INSERT INTO integration_items
    (project_id,card_id,repository_key,target_branch,source_head,target_head,card_fingerprint,preview_token,state,reason,created_at,updated_at,integrated_head,approval_mode)
    VALUES (?,?,?,?,?,?,?,NULL,'integrated',NULL,?,?,?,'manual')`)
    .run(project.id, card.id, worktreeRepositoryKey(repo), git(repo, ['branch', '--show-current']), landed, base, fingerprint, now, now, landed);
  store.db.prepare(`INSERT INTO integration_reviews (item_id,card_id,source_head,target_head,card_fingerprint,reviewed_at)
    VALUES (?,?,?,?,?,?)`).run(item.lastInsertRowid, card.id, landed, base, fingerprint, now);
  store.db.prepare(`INSERT INTO integration_test_runs
    (item_id,card_id,source_head,target_head,card_fingerprint,script_name,script_hash,state,exit_code,output_tail,started_at,ended_at)
    VALUES (?,?,?,?,?,'test:smoke','synthetic-script','passed',0,'synthetic',?,?)`)
    .run(item.lastInsertRowid, card.id, landed, base, fingerprint, now, now);
  store.db.prepare(`INSERT INTO integration_items
    (project_id,card_id,repository_key,target_branch,source_head,target_head,card_fingerprint,preview_token,state,reason,created_at,updated_at,integrated_head,approval_mode)
    VALUES (?,?,?,?,?,?,?,NULL,'blocked',?,?,?,NULL,NULL)`)
    .run(project.id, draftCard.id, worktreeRepositoryKey(repo), git(repo, ['branch', '--show-current']), draftHead, landed,
      'd'.repeat(64), 'Synthetischer Review noch offen', now, now);

  const first = await projectChangelog(store, project.id, 'week');
  if (first.integrationReceipts[0]?.headPresence !== 'present' || !first.integrationReceipts[0]?.review?.matchesSnapshot
    || !first.integrationReceipts[0]?.test?.matchesSnapshot) throw new Error('Saved receipt was not bound to the current Git HEAD and matching checks.');
  if (first.agentRunTotal !== 2 || !first.agentRuns.some((run) => run.id === session.id)
    || !first.agentRuns.some((run) => run.id === draftSession.id)) throw new Error('Saved card sessions are missing from the changelog.');
  const includingWorktree = await projectChangelog(store, project.id, 'week', new Date(), 'saved-worktrees');
  if (!includingWorktree.commits.some((entry) => entry.hash === draftHead && entry.sources?.some((source) => source.kind === 'card-worktree' && source.cardId === draftCard.id)))
    throw new Error('Draft card commit was not kept separate from project HEAD.');
  if (!first.cardEvents?.some((event) => event.cardId === card.id && event.kind === 'completed')
    || !first.cardEvents.some((event) => event.cardId === card.id && event.kind === 'moved')) {
    throw new Error('Stored card transition evidence is missing from the changelog.');
  }

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (condition, label) => {
      for (let i = 0; i < 160; i++) {
        const value = await condition();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Changelog UI timeout: ' + label + ' / ' + document.body.textContent?.slice(-600));
    };
    const select = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelector('.sidebar')?.textContent?.includes('Changelog Smoke'), 'selected project');
    const nav = await wait(() => [...document.querySelectorAll('.sidebar button')].find((button) => button.textContent?.trim() === 'Changelog'), 'changelog navigation');
    nav.click();
    const story = await wait(() => document.querySelector('.changelog-card-stories')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-card-stories') : null, 'card evidence story');
    const previewPanel = await wait(() => document.querySelector('.project-static-preview'), 'project static preview');
    const createPreview = [...previewPanel.querySelectorAll('button')].find((button) => button.textContent?.includes('Statische Vorschau erstellen'));
    if (!createPreview || createPreview.disabled) throw new Error('Die statische HEAD-Vorschau ist nicht bedienbar.');
    createPreview.click();
    await wait(() => previewPanel.textContent?.includes('Live aus diesem Projekt-HEAD'), 'live static preview');
    await wait(() => [...previewPanel.querySelectorAll('button')].some((button) => button.textContent?.includes('Vorschau öffnen') && !button.disabled), 'opened static preview');
    const staticState = await window.studio.projectStaticPreviewStatus(${JSON.stringify(project.id)});
    if (staticState?.state !== 'live' || staticState.head !== ${JSON.stringify(landed)} || staticState.fileCount !== 1)
      throw new Error('Die statische Vorschau ist nicht an den synthetischen Projekt-HEAD gebunden.');
    [...previewPanel.querySelectorAll('button')].find((button) => button.textContent?.includes('Anhalten'))?.click();
    await wait(() => previewPanel.textContent?.includes('Vorschau angehalten'), 'stopped static preview');
    const landedStory = Array.from(story.querySelectorAll(':scope > ol > li')).find((row) => row.textContent?.includes('Changelog evidence card'));
    if (!landedStory?.textContent?.includes('Im aktuellen Projekt-HEAD nachweisbar')
      || !landedStory.textContent.includes('Synthetic changelog CLI: mit Exit 0 beendet')) throw new Error('Card story lost linked integration or run evidence.');
    const deliveries = await wait(() => document.querySelector('.changelog-deliveries')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-deliveries') : null, 'saved receipt');
    if (!deliveries.textContent.includes('Im aktuellen Projekt-HEAD nachweisbar')
      || !deliveries.textContent.includes('Diff: für diesen Stand geprüft')
      || !deliveries.textContent.includes('test:smoke: passed, Exit 0')) throw new Error('Changelog lost current or matching evidence.');
    const runLink = landedStory.querySelector('.changelog-story-evidence button');
    if (!runLink) throw new Error('Saved run was not linked from the card story.');
    runLink.click();
    await wait(() => document.querySelector('.activity-transcript-output')?.textContent?.includes('SYNTHETIC_CHANGELOG_RUN'), 'linked saved session');
    nav.click();
    await wait(() => document.querySelector('.changelog-card-stories')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-card-stories') : null, 'reopened Changelog');
    const outcome = await wait(() => document.querySelector('.changelog-current')?.textContent?.includes('Navigation draft card')
      ? document.querySelector('.changelog-current') : null, 'two-card project outcome');
    if (!outcome.textContent.includes('Changelog evidence card') || !outcome.textContent.includes('Im aktuellen Projekt-HEAD nachweisbar')
      || !outcome.textContent.includes('Synthetischer Review noch offen')) throw new Error('Project outcome mixed delivered and pending card evidence.');
    document.querySelector('.changelog-project-results .integration-results summary')?.click();
    const folder = await wait(() => document.querySelector('.changelog-project-results .integration-results-body')?.textContent?.includes('Synthetischer Review noch offen')
      ? document.querySelector('.changelog-project-results .integration-results-body') : null, 'project result folder');
    if (!folder.textContent.includes('Changelog evidence card') || !folder.textContent.includes('Navigation draft card')
      || !folder.textContent.includes('Commit im aktuellen Ziel nachweisbar')) throw new Error('Project result folder did not join the landed and blocked cards.');
    const pendingRow = Array.from(folder.querySelectorAll('li')).find((row) => row.textContent?.includes('Navigation draft card'));
    pendingRow?.querySelector('button')?.click();
    await wait(() => document.querySelector('.card-drawer')?.textContent?.includes('Navigation draft card'), 'linked pending card');
    return true;
  })()`);

  const screenshotDir = process.env.BRANCHLOOM_CHANGELOG_SCREENSHOT_DIR;
  if (screenshotDir) {
    if (!isAbsolute(screenshotDir)) throw new Error('Changelog screenshot directory must be absolute.');
    mkdirSync(screenshotDir, { recursive: true });
    await window.webContents.executeJavaScript(`(async () => {
      [...document.querySelectorAll('.sidebar button')].find((button) => button.textContent?.trim() === 'Changelog')?.click();
      for (let attempt = 0; attempt < 100; attempt++) {
        if (document.querySelector('.changelog-dashboard') && document.querySelector('.changelog-timeline')) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Changelog dashboard did not reopen for screenshot.');
    })()`);
    const originalBounds = window.getBounds();
    await window.webContents.executeJavaScript(`(() => {
      const style = document.createElement('style');
      style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
      document.head.append(style);
    })()`);
    const captureStyles: Array<{ file: string; theme: string; buttonBackground: string; buttonColor: string; buttonDisabled: boolean }> = [];
    for (const [theme, width, height, file] of [
      ['light', 1440, 900, 'changelog-light-desktop.png'],
      ['dark', 1440, 900, 'changelog-dark-desktop.png'],
      ['light', 430, 760, 'changelog-light-narrow.png'],
      ['dark', 430, 760, 'changelog-dark-narrow.png'],
    ] as const) {
      window.setSize(width, height);
      const observed = await window.webContents.executeJavaScript(`(async () => {
        document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        document.querySelector(${JSON.stringify(width === 430 ? '.mobile-workspace' : '.changelog-page')})?.scrollIntoView({ block: 'start' });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const button = document.querySelector('.changelog-controls-primary > button');
        const style = button && getComputedStyle(button);
        return { theme: document.documentElement.dataset.theme, buttonBackground: style?.backgroundColor ?? '',
          buttonColor: style?.color ?? '', buttonDisabled: button?.disabled ?? false };
      })()`);
      captureStyles.push({ file, ...observed });
      if (observed.theme !== theme || observed.buttonBackground !== (theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(40, 40, 43)')) {
        throw new Error(`Changelog screenshot captured with stale theme styles: ${file} ${JSON.stringify(observed)}`);
      }
      // capturePage can otherwise return the frame just before a theme or
      // window-size repaint, even though the DOM state has already changed.
      await new Promise((resolve) => setTimeout(resolve, 500));
      writeFileSync(join(screenshotDir, file), (await window.capturePage()).toPNG());
      if (width === 430) {
        await window.webContents.executeJavaScript(`(async () => {
          document.querySelector('.changelog-activity-chart')?.scrollIntoView({ block: 'start' });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        })()`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        writeFileSync(join(screenshotDir, file.replace('.png', '-feed.png')), (await window.capturePage()).toPNG());
      }
      await window.webContents.executeJavaScript(`(async () => {
        const details = document.querySelector('.changelog-project-results .integration-results');
        if (!details?.open) details?.querySelector('summary')?.click();
        for (let attempt = 0; attempt < 100; attempt++) {
          if (details?.querySelector('.integration-results-body')?.textContent?.includes('Navigation draft card')) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        details?.scrollIntoView({ block: 'start' });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      writeFileSync(join(screenshotDir, file.replace('.png', '-results.png')), (await window.capturePage()).toPNG());
      await window.webContents.executeJavaScript(`document.querySelector('.changelog-project-results .integration-results[open] > summary')?.click()`);
    }
    writeFileSync(join(screenshotDir, 'capture-styles.json'), JSON.stringify(captureStyles, null, 2));
    window.setBounds(originalBounds);
  }

  git(repo, ['reset', '--hard', base]);
  const afterReset = await projectChangelog(store, project.id, 'week');
  if (afterReset.integrationReceipts[0]?.headPresence !== 'missing') throw new Error('Rewound HEAD was still reported as integrated.');
}
