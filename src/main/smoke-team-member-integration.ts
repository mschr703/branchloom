import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shell, type BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import type { TeamLocalService } from './team-local-service';
import { TeamMemberTransferStore } from './team-member-transfer-store';
import { setIntegrationTestScript } from './integration-evidence';

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`Synthetic member Git fixture failed: ${result.stderr || result.error}`);
  return result.stdout.trim();
}

/** From the waiting result under „Entscheidungen“ to the adoption at the card, with a real, quarantined Git bundle through renderer and IPC. */
export async function runTeamMemberIntegrationVisibleSmoke(window: BrowserWindow, store: StudioStore,
  appDataDirectory: string, host: TeamLocalService, workspaceId: string, memberId: string): Promise<void> {
  // The project must be separate from Electron userData; the importer rejects
  // any review checkout nested in the project or application data.
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-inbox-'));
  // Exercise the real IPC import without opening Explorer on the user's desktop.
  // OS folder opening is outside the behavior checked by this smoke.
  const openPath = shell.openPath;
  shell.openPath = async () => '';
  try {
    const projectPath = join(root, 'host');
    const memberPath = join(root, 'member');
    mkdirSync(projectPath);
    git(projectPath, 'init', '-q');
    writeFileSync(join(projectPath, 'package.json'), JSON.stringify({ name: 'synthetic-member-review',
      version: '1.0.0', scripts: { 'test:review': 'node -e "process.exit(0)"' } }));
    const baseLines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
    writeFileSync(join(projectPath, 'base.txt'), `${baseLines.join('\n')}\n`);
    git(projectPath, 'add', '-A');
    git(projectPath, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', 'synthetic base');
    const baseCommit = git(projectPath, 'rev-parse', 'HEAD');
    git(root, 'clone', '-q', projectPath, memberPath);
    const project = store.createProject({ name: 'Synthetic member integration', path: projectPath });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Review a teammate result', description: 'Synthetic source-app smoke fixture.' });
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'test:review' });
    await host.addProject(project.id, workspaceId);
    const runId = randomUUID();
    const transferId = randomUUID();
    const branch = `branchloom/member-${runId}`;
    git(memberPath, 'checkout', '-q', '-b', branch);
    const share = (message: string) => {
      git(memberPath, 'add', '-A');
      git(memberPath, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', message);
    };
    // One changed line, one line that is only indented, and a new file in a commit of its own.
    writeFileSync(join(memberPath, 'base.txt'), `${baseLines.join('\n').replace('line 20\n', 'changed line 20\n').replace('line 24\n', '  line 24\n')}\n`);
    share('synthetic teammate change');
    writeFileSync(join(memberPath, 'feature.txt'), 'synthetic teammate result\n');
    share('synthetic teammate result');
    const headCommit = git(memberPath, 'rev-parse', 'HEAD');
    const bundlePath = join(root, 'result.bundle');
    git(memberPath, 'bundle', 'create', bundlePath, `refs/heads/${branch}`, `^${baseCommit}`);
    const bundle = readFileSync(bundlePath);
    const transferStore = new TeamMemberTransferStore(store.db, appDataDirectory);
    transferStore.receive({ protocolVersion: 1, transferId, workspaceId, projectId: project.id,
      cardId: card.id, runId, memberId, deviceId: randomUUID(), baseCommit, headCommit,
      bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex'),
      changedPaths: ['base.txt', 'feature.txt'], createdAt: new Date().toISOString() }, bundle);
    await new Promise<void>((resolve, reject) => {
      window.webContents.once('did-finish-load', () => resolve());
      window.webContents.once('did-fail-load', (_event, _code, detail) => reject(new Error(detail)));
      window.webContents.reload();
    });
    const outcome: { projectId: string; cardId: string } | { smokeError: string } =
      await window.webContents.executeJavaScript(`(async () => {
      const wait = async (predicate, label, attempts = 500) => {
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          const value = predicate(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Member result smoke timed out: ' + label);
      };
      const selectValue = (element, value) => {
        if (!(element instanceof HTMLSelectElement)) throw new Error('Member result selector is missing.');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('change', { bubbles: true }));
      };
      selectValue(await wait(() => document.querySelector('#project-select'), 'project selector'), ${JSON.stringify(project.id)});
      const reviews = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
        .find((button) => button.querySelector('.nav-label')?.textContent === 'Entscheidungen'), 'project decisions');
      if (!reviews.checkVisibility()) throw new Error('Decisions navigation is hidden.');
      reviews.click();
      const waiting = await wait(() => {
        const list = document.querySelector('.team-waiting-results');
        return reviews.getAttribute('aria-current') === 'page' && list?.checkVisibility() && list.textContent.includes('Review a teammate result') && list;
      }, 'waiting result');
      waiting.querySelector('button').click();
      const drawer = await wait(() => { const found = document.querySelector('.card-drawer'); return found?.checkVisibility() && found; }, 'card of the result');
      const action = (name) => [...drawer.querySelectorAll('button')].find((button) => button.textContent?.trim() === name && button.checkVisibility() && !button.disabled);
      const diffText = () => [...drawer.querySelectorAll('.review-diff-lines')].map((lines) => lines.textContent).join('\\n');
      const option = (label) => [...drawer.querySelectorAll('.review-diff-check')].find((item) => item.textContent === label)?.querySelector('input');
      const late = (error) => { throw new Error(error.message + ': ' + drawer.textContent.slice(-1600)); };
      await wait(() => drawer.querySelectorAll('.review-diff-file').length === 2 && diffText().includes('synthetic teammate result')
        && diffText().includes('changed line 20') && action('Übernehmen') && action('Nicht übernehmen'), 'comparison at the card', 1200).catch(late);
      if (!drawer.textContent.includes('npm run test:review')) throw new Error('The card does not say which test runs before the adoption.');
      if (diffText().includes('line 12')) throw new Error('Unchanged lines were not folded.');
      if (document.documentElement.scrollHeight > innerHeight) throw new Error('The comparison makes the window itself scroll.');
      drawer.querySelector('button.review-diff-fold').click();
      await wait(() => diffText().includes('line 12'), 'unchanged lines of a file');
      option('Leerraum ausblenden').click();
      await wait(() => drawer.textContent.includes('Leerraum ausgeblendet. 2 geänderte Zeilen fehlen hier.')
        && diffText().includes('changed line 20'), 'comparison without white space');
      option('Leerraum ausblenden').click();
      await wait(() => !drawer.textContent.includes('Leerraum ausgeblendet.'), 'comparison with white space');
      return { projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} };
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if ('smokeError' in outcome) throw new Error(outcome.smokeError);
    const screenshot = process.env.BRANCHLOOM_MEMBER_INTEGRATION_SCREENSHOT;
    if (screenshot) {
      const originalSize = window.getSize();
      try {
        window.setSize(1440, 900);
        await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        writeFileSync(screenshot, (await window.capturePage()).toPNG());
        process.stdout.write(`TEAM_MEMBER_INTEGRATION_SCREENSHOT=${screenshot}\n`);
      } finally { window.setSize(originalSize[0]!, originalSize[1]!); }
    }
    if (git(projectPath, 'rev-parse', 'HEAD') !== baseCommit ||
      (await window.webContents.executeJavaScript(`window.studio.integrationEvidence(${JSON.stringify(card.id)})`)).test !== null) {
      throw new Error('Looking at the result changed the host Git checkout or ran a test without consent.');
    }
    const adopted: { quiet: true } | { smokeError: string } = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (predicate, label) => {
        for (let attempt = 0; attempt < 1200; attempt += 1) {
          const value = predicate(); if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Member result smoke timed out: ' + label + ': ' + document.querySelector('.card-drawer')?.textContent.slice(-1600));
      };
      const action = (name) => [...document.querySelectorAll('.card-drawer button')].find((button) => button.textContent?.trim() === name && button.checkVisibility() && !button.disabled);
      action('Übernehmen').click();
      (await wait(() => action('Geprüft, jetzt übernehmen') ?? (document.querySelector('.card-drawer')?.textContent.includes('Ins Projekt übernommen') && document.body), 'passed test')).click();
      await wait(() => document.querySelector('.card-drawer')?.textContent.includes('Ins Projekt übernommen') && action('Zurücknehmen'), 'adoption');
      document.querySelector('.card-drawer .card-drawer-close, .card-drawer [aria-label="Schließen"]')?.click();
      [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((button) => button.querySelector('.nav-label')?.textContent === 'Entscheidungen').click();
      await wait(() => document.querySelector('.decision-quiet')?.checkVisibility() && !document.querySelector('.team-waiting-results'), 'nothing left to decide');
      return { quiet: true };
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if ('smokeError' in adopted) throw new Error(adopted.smokeError);
    if (readFileSync(join(projectPath, 'feature.txt'), 'utf8').trim() !== 'synthetic teammate result' || git(projectPath, 'status', '--porcelain')
      || !readFileSync(join(projectPath, 'base.txt'), 'utf8').includes('changed line 20')) throw new Error('The adopted result is not in the host project.');
  } finally {
    shell.openPath = openPath;
    // Windows may retain a Git handle until Electron exits. A cleanup failure
    // must not hide a more useful renderer or integration assertion.
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
    catch { /* Disposable smoke fixture; the temporary directory is swept by the OS. */ }
  }
}
