import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { recordCodexObservedEvents } from './codex-observed-events';
import { recordSessionLaunch } from './session-evidence';
import { projectChangelog } from './changelog';
import { worktreeRepositoryKey } from './git-worktree';
import type { StudioStore } from './store';

function git(cwd: string, args: string[], at?: string): string {
  // Keep the synthetic author, repository and local-only remote independent of the caller's Git settings.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', ...args], {
    encoding: 'utf8', windowsHide: true,
    env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_ALLOW_PROTOCOL: 'file', ...(at && { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }) },
  }).trim();
}

function commit(cwd: string, contents: string): string {
  writeFileSync(join(cwd, 'flow.txt'), contents);
  git(cwd, ['add', '--', 'flow.txt']);
  git(cwd, ['commit', '-qm', 'Synthetic changelog flow']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** Separate, screenshot-only history. No CLI profile is launched and both repositories live under the smoke root. */
function createScreenshotProject(store: StudioStore, root: string): string {
  const repo = join(root, 'reiseplaner');
  const origin = join(root, 'reiseplaner.git');
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['init', '-q', '--bare', '-b', 'main', origin]);
  git(repo, ['remote', 'add', 'origin', origin]);
  for (const [minutes, subject, file, content, push] of [
    [126, 'Reiseziele nach Entfernung sortieren', 'ziele.ts', 'export const byDistance = (a: number, b: number) => a - b;', true],
    [94, 'Abfahrtszeit neben dem Gleis anzeigen', 'abfahrt.html', '<time>08:45</time> · Gleis 4', false],
    [57, 'Umstiege im Reiseplan hervorheben', 'reiseplan.css', '.transfer { font-weight: 600; }', true],
    [21, 'Gespeicherte Routen filtern', 'routen.ts', 'export const saved = (route: { saved: boolean }) => route.saved;', false],
  ] as const) {
    writeFileSync(join(repo, file), content + '\n');
    git(repo, ['add', '--', file]);
    git(repo, ['-c', 'user.name=Lea Sommer', 'commit', '-qm', subject], ago(minutes));
    if (push) git(repo, ['push', '-qu', 'origin', 'main'], ago(minutes - 13));
  }
  const project = store.createProject({ name: 'Reiseplaner', path: repo });
  const review = store.snapshot(project.id).columns[3]!;
  const dates = store.db.prepare('UPDATE sessions SET started_at = ?, ended_at = ?, state = ?, exit_code = ? WHERE project_id = ? AND id = ?');
  const cardDates = store.db.prepare('UPDATE cards SET created_at = ?, updated_at = ? WHERE project_id = ? AND id = ?');
  for (const [name, tasks] of [
    ['Mira', [['Ziele sortieren', 161, 130], ['Umstiege markieren', 87, 43], ['Kartenansicht prüfen', 42, 0]]],
    ['Felix', [['Gleis und Abfahrt anzeigen', 124, 92], ['Routen filtern', 84, 25]]],
    ['Juno', [['Fahrplan importieren', 132, 82], ['Nachtzüge ergänzen', 65, 14]]],
  ] as const) {
    const agent = store.saveAgent({ name, kind: name === 'Mira' ? 'codex' : 'custom', command: process.execPath, args: [], model: null, enabled: true });
    for (const [title, start, end] of tasks) {
      const card = store.createCard({ projectId: project.id, columnId: review.id, title });
      const run = store.createSession({ cardId: card.id, agentId: agent.id });
      if (end) store.finishSession(run.id, 'exited', 0);
      if (title === 'Umstiege markieren' || title === 'Gleis und Abfahrt anzeigen') {
        // Synthetic CLI receipts bound to the fixture's real commits and local file remote.
        const isPush = title === 'Umstiege markieren';
        const startHead = git(repo, ['rev-parse', isPush ? 'HEAD~2' : 'HEAD~3']);
        const endHead = git(repo, ['rev-parse', isPush ? 'HEAD~1' : 'HEAD~2']);
        recordSessionLaunch(store, { sessionId: run.id, agentName: name, agentKind: agent.kind,
          mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
          sources: ['card-text'], promptDelivery: 'argv',
          git: { scope: 'card-worktree', head: startHead, dirty: false, checkedAt: ago(start) } });
        store.db.prepare("INSERT INTO session_run_git_result VALUES (?, 'card-worktree', ?, 0, ?, '[]', 0, 0, 0)")
          .run(run.id, endHead, ago(end));
        if (isPush) {
          const base = git(repo, ['rev-parse', 'HEAD~3']);
          recordCodexObservedEvents(store, run.id, [{ kind: 'command-finished', result: 'completed', exitCode: 0,
            mainUpdate: { before: base.slice(0, 10), after: endHead.slice(0, 10) } }]);
          store.db.prepare('UPDATE codex_observed_events SET observed_at=? WHERE session_id=?').run(ago(44), run.id);
        }
      }
      if (title === 'Nachtzüge ergänzen') {
        store.setCardCompleted({ id: card.id, completed: true });
        store.db.prepare("UPDATE card_schedule_events SET recorded_at = ? WHERE card_id = ? AND kind = 'completion'")
          .run(ago(end - 2), card.id);
      }
      dates.run(ago(start), end ? ago(end) : null, end ? 'exited' : 'running', end ? 0 : null, project.id, run.id);
      cardDates.run(ago(start + 5), ago(end), project.id, card.id);
    }
  }
  return project.id;
}

const rendererHelpers = `
  const wait = async (condition, label) => {
    for (let i = 0; i < 160; i++) {
      const value = await condition();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Changelog UI timeout: ' + label);
  };
  const visible = (selector) => [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length);
  const inspector = () => visible('dialog.cl-inspector[open]');
  const closeInspector = async () => {
    inspector().querySelector('button[aria-label="Schließen"]').click();
    await wait(() => !inspector(), 'close details');
  };
  const navigate = async () => {
    const nav = await wait(() => [...document.querySelectorAll('.sidebar button')].find((button) =>
      ['Changelog', 'Projektverlauf'].includes(button.textContent?.trim())), 'changelog navigation');
    nav.click();
    await wait(() => document.querySelector('.changelog-dashboard') && visible('.changelog-lanes button[data-run]') &&
      document.querySelector('.changelog-timeline'), 'changelog timeline');
  };
  const selectProject = async (id) => {
    const select = await wait(() => document.querySelector('#project-select option[value="' + id + '"]')?.parentElement, 'project selector');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, id);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => document.querySelector('.sidebar .project-switcher-name')?.textContent === select.selectedOptions[0]?.textContent,
      'selected project');
    await navigate();
  };
  const expand = async (selector) => {
    const summary = await wait(() => visible(selector + ' > summary'), selector);
    if (!summary.parentElement.open) summary.click();
    await wait(() => summary.parentElement.open, 'open ' + selector);
  };
  const resultFolder = async () => {
    await expand('details.changelog-archive');
    await expand('.changelog-project-results .integration-results');
    const folder = await wait(() => {
      const body = visible('.changelog-project-results .integration-results-body');
      return body?.textContent.includes('Synthetischer Review noch offen') && body;
    }, 'project result folder');
    if (!folder.textContent.includes('Changelog evidence card') || !folder.textContent.includes('Navigation draft card')
      || !folder.textContent.includes('Commit im aktuellen Ziel nachweisbar')) throw new Error('Project result folder did not join the landed and blocked cards.');
    return folder;
  };
`;

/** An isolated renderer/IPC/Git acceptance for persisted changelog receipts. */
export async function runChangelogVisibleSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const screenshotDir = process.env.BRANCHLOOM_CHANGELOG_SCREENSHOT_DIR;
  if (screenshotDir && !isAbsolute(screenshotDir)) throw new Error('Changelog screenshot directory must be absolute.');
  const repo = join(root, 'changelog-repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  const base = commit(repo, 'base\n');
  writeFileSync(join(repo, 'index.html'), '<!doctype html><meta charset="utf-8"><style>body{font:18px system-ui;margin:64px;color:#24262b}main{max-width:640px;border-top:4px solid #404654;padding-top:24px}</style><main><h1>Synthetisches Projektergebnis</h1><p>Diese Seite stammt aus einem geprüften Git-Commit.</p></main>');
  git(repo, ['add', '--', 'index.html']);
  git(repo, ['commit', '-qm', 'Synthetic static entry']);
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
    ${rendererHelpers}
    await selectProject(${JSON.stringify(project.id)});
    const openDialog = async (selector, label) => {
      const button = await wait(() => visible(selector), label);
      button.focus();
      if (document.activeElement !== button || button.disabled) throw new Error(label + ' is not keyboard accessible.');
      button.click();
      return wait(inspector, label + ' dialog');
    };
    const gitDetails = await openDialog('.changelog-lanes button[data-point], .changelog-lanes button[data-cluster]', 'Git timeline marker');
    if (!gitDetails.textContent.includes('Synthetic changelog flow') && !gitDetails.textContent.includes('Synthetic static entry'))
      throw new Error('Git marker did not reveal a stored commit.');
    await closeInspector();
    const commit = await openDialog('button[data-commit="${landed}"]', 'landed commit');
    if (!commit.textContent.includes('${landed}') || !commit.textContent.includes('flow.txt'))
      throw new Error('Git details lack the selected revision or changed file.');
    await closeInspector();
    const run = await openDialog('.changelog-lanes button[data-run="${draftSession.id}"]', 'draft run');
    const action = (label) => [...run.querySelectorAll('button:enabled')].find((button) => button.textContent.includes(label));
    if (!run.textContent.includes('#${draftCard.id.slice(0, 6)}') || !run.textContent.includes('Synthetic changelog CLI')
      || !action('Karte öffnen') || !action('Sitzung öffnen')) throw new Error('Run details lost agent, card or source links.');
    action('Sitzung öffnen').click();
    await wait(() => visible('.activity-transcript-output')?.textContent.includes('SYNTHETIC_DRAFT_RUN'), 'draft session from timeline');
    document.querySelector('button[aria-label="Verlauf schließen"]').click();
    await navigate();
    await expand('details.changelog-preview');
    await expand('details.changelog-archive');
    const story = await wait(() => document.querySelector('.changelog-card-stories')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-card-stories') : null, 'card evidence story');
    const previewPanel = await wait(() => visible('.project-static-preview'), 'project static preview');
    const createPreview = await wait(() => [...previewPanel.querySelectorAll('button:enabled')].find((button) =>
      button.textContent?.includes('Statische Vorschau erstellen')), 'enabled static preview');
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
    if (document.querySelector('details.changelog-evidence-details')) await expand('details.changelog-evidence-details');
    const deliveries = await wait(() => visible('.changelog-deliveries')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-deliveries') : null, 'saved receipt');
    if (!deliveries.textContent.includes('Im aktuellen Projekt-HEAD nachweisbar')
      || !deliveries.textContent.includes('Diff: für diesen Stand geprüft')
      || !deliveries.textContent.includes('test:smoke: passed, Exit 0')) throw new Error('Changelog lost current or matching evidence.');
    const runLink = landedStory.querySelector('.changelog-story-evidence button');
    if (!runLink) throw new Error('Saved run was not linked from the card story.');
    runLink.click();
    await wait(() => document.querySelector('.activity-transcript-output')?.textContent?.includes('SYNTHETIC_CHANGELOG_RUN'), 'linked saved session');
    document.querySelector('button[aria-label="Verlauf schließen"]').click();
    await navigate();
    await expand('details.changelog-archive');
    await wait(() => document.querySelector('.changelog-card-stories')?.textContent?.includes('Changelog evidence card')
      ? document.querySelector('.changelog-card-stories') : null, 'reopened Changelog');
    const outcome = await wait(() => document.querySelector('.changelog-current')?.textContent?.includes('Navigation draft card')
      ? document.querySelector('.changelog-current') : null, 'two-card project outcome');
    if (!outcome.textContent.includes('Changelog evidence card') || !outcome.textContent.includes('Im aktuellen Projekt-HEAD nachweisbar')
      || !outcome.textContent.includes('Synthetischer Review noch offen')) throw new Error('Project outcome mixed delivered and pending card evidence.');
    await resultFolder();
    document.querySelector('.changelog-project-results .integration-results > summary').click();
    await wait(() => !document.querySelector('.changelog-project-results .integration-results-body'), 'close result folder');
    const folder = await resultFolder();
    const pendingRow = Array.from(folder.querySelectorAll('li')).find((row) => row.textContent?.includes('Navigation draft card'));
    pendingRow?.querySelector('button')?.click();
    await wait(() => document.querySelector('.card-drawer')?.textContent?.includes('Navigation draft card'), 'linked pending card');
    document.querySelector('.card-drawer button[aria-label="Karte schließen"]').click();
    return true;
  })()`);

  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    const originalBounds = window.getBounds();
    const captureStyles: Array<{ file: string; theme: string; buttonBackground: string; buttonColor: string; buttonDisabled: boolean }> = [];
    const capture = async (file: string) => {
      // capturePage can return the frame before the requested resize or theme change.
      await new Promise((resolve) => setTimeout(resolve, 350));
      const image = await window.capturePage();
      if (image.isEmpty()) throw new Error(`Empty screenshot: ${file}`);
      writeFileSync(join(screenshotDir, file), image.toPNG());
    };
    try {
      // Capture the verified result folder before switching to the richer timeline fixture.
      for (const surface of ['results', 'timeline']) {
        const folder = surface === 'results';
        if (folder) {
          await window.webContents.executeJavaScript(`(async () => {
            ${rendererHelpers}
            await navigate();
            await resultFolder();
          })()`);
        } else {
          const screenshotId = createScreenshotProject(store, root);
          await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
          await window.webContents.executeJavaScript(`(async () => {
            ${rendererHelpers}
            await selectProject(${JSON.stringify(screenshotId)});
            await wait(() => ['Mira', 'Felix', 'Juno'].every((name) => visible('.changelog-lanes')?.textContent.includes(name))
              && visible('button[data-commit]') && visible('.cl-lane .cl-run.active')
              && visible('.cl-events .cl-complete'), 'named screenshot lanes, active run, card completion and commits');
          })()`);
        }
        await window.webContents.executeJavaScript(`(() => {
          const style = document.createElement('style');
          style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
          document.head.append(style);
        })()`);
        for (const [theme, width, height, file] of [
          ['light', 1440, 900, 'changelog-light-desktop.png'],
          ['dark', 1440, 900, 'changelog-dark-desktop.png'],
          ['light', 430, 760, 'changelog-light-narrow.png'],
          ['dark', 430, 760, 'changelog-dark-narrow.png'],
        ] as const) {
          window.setContentSize(width, height);
          const observed = await window.webContents.executeJavaScript(`(async () => {
            ${rendererHelpers}
            document.documentElement.dataset.theme = ${JSON.stringify(theme)};
            await wait(() => Math.abs(innerWidth - ${width}) <= 1 && Math.abs(innerHeight - ${height}) <= 1, 'screenshot viewport');
            await document.fonts.ready;
            const target = ${folder ? "(await resultFolder()).closest('details')" : width === 430 ? "visible('.mobile-workspace')" : "visible('.changelog-page')"};
            target.scrollIntoView({ block: 'start' });
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await wait(() => {
              const axis = document.querySelector('.cl-clock');
              const last = axis?.querySelector('time.last');
              return last && Math.abs(last.getBoundingClientRect().right - axis.getBoundingClientRect().right) < 2;
            }, 'timeline spans current viewport');
            if (document.querySelector('.changelog-page').scrollWidth > document.querySelector('.changelog-page').clientWidth + 1)
              throw new Error('Changelog overflow after window resize');
            const button = await wait(() => visible('.changelog-controls-primary > button:enabled'), 'refresh button');
            const style = getComputedStyle(button);
            return { theme: document.documentElement.dataset.theme, buttonBackground: style.backgroundColor,
              buttonColor: style.color, buttonDisabled: button.disabled };
          })()`);
          if (observed.theme !== theme || observed.buttonBackground !== (theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(40, 40, 43)')) {
            throw new Error(`Changelog screenshot captured with stale theme styles: ${file} ${JSON.stringify(observed)}`);
          }
          if (folder) {
            await capture(file.replace('.png', '-results.png'));
            continue;
          }
          captureStyles.push({ file, ...observed });
          await capture(file);
          if (width === 430) {
            await window.webContents.executeJavaScript(`document.querySelector('.changelog-timeline').scrollIntoView({ block: 'start' })`);
            await capture(file.replace('.png', '-feed.png'));
          }
          if ((width === 1440 && theme === 'light') || (width === 430 && theme === 'dark')) {
            for (const kind of ['run', 'commit']) {
              await window.webContents.executeJavaScript(`(async () => {
                ${rendererHelpers}
                visible('button[data-${kind}]').click();
                await wait(inspector, '${kind} details');
              })()`);
              await capture(file.replace('.png', `-${kind}.png`));
              await window.webContents.executeJavaScript(`(async () => {
                ${rendererHelpers}
                await closeInspector();
              })()`);
            }
            await window.webContents.executeJavaScript(`(async () => {
              ${rendererHelpers}
              if (!visible('.changelog-event-push button')) visible('.cl-feed .cl-more')?.click();
              const button = await wait(() => visible('.changelog-event-push button'), 'main push');
              button.click();
              const details = await wait(inspector, 'push details');
              await wait(() => details.querySelectorAll('.cl-push-change').length === 2, 'two main changes');
              if (!details.textContent.includes('Gleis und Abfahrt anzeigen') ||
                !details.textContent.includes('Umstiege markieren') || !details.querySelector('dl')?.textContent.includes('Mira'))
                throw new Error('Missing run or card references in push details');
              if (details.scrollWidth > details.clientWidth + 1) throw new Error('Push details overflow');
            })()`);
            await capture(file.replace('.png', '-push.png'));
            await window.webContents.executeJavaScript(`(async () => {
              ${rendererHelpers}
              await closeInspector();
              const more = visible('.cl-feed .cl-more');
              if (more?.textContent.includes('Weniger Ereignisse')) more.click();
            })()`);
          }
        }
      }
      writeFileSync(join(screenshotDir, 'capture-styles.json'), JSON.stringify(captureStyles, null, 2));
    } finally { window.setBounds(originalBounds); }
  }

  git(repo, ['reset', '--hard', base]);
  const afterReset = await projectChangelog(store, project.id, 'week');
  if (afterReset.integrationReceipts[0]?.headPresence !== 'missing') throw new Error('Rewound HEAD was still reported as integrated.');
}
