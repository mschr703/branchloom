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

/** Exercises the owner inbox with a real, quarantined Git bundle through renderer and IPC. */
export async function runTeamMemberIntegrationVisibleSmoke(window: BrowserWindow, store: StudioStore,
  appDataDirectory: string, host: TeamLocalService, workspaceId: string, memberId: string): Promise<void> {
  // The project must be separate from Electron userData; the importer rejects
  // any review checkout nested in the project or application data.
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-inbox-'));
  // Exercise the real IPC import without opening Explorer on the user's desktop.
  // OS folder opening is outside the owner inbox behavior checked by this smoke.
  const openPath = shell.openPath;
  shell.openPath = async () => '';
  try {
    const projectPath = join(root, 'host');
    const memberPath = join(root, 'member');
    mkdirSync(projectPath);
    git(projectPath, 'init', '-q');
    writeFileSync(join(projectPath, 'package.json'), JSON.stringify({ name: 'synthetic-member-review',
      version: '1.0.0', scripts: { 'test:review': 'node -e "process.exit(0)"' } }));
    writeFileSync(join(projectPath, 'base.txt'), 'base\n');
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
    writeFileSync(join(memberPath, 'feature.txt'), 'synthetic teammate result\n');
    git(memberPath, 'add', '-A');
    git(memberPath, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', 'synthetic teammate result');
    const headCommit = git(memberPath, 'rev-parse', 'HEAD');
    const bundlePath = join(root, 'result.bundle');
    git(memberPath, 'bundle', 'create', bundlePath, `refs/heads/${branch}`, `^${baseCommit}`);
    const bundle = readFileSync(bundlePath);
    const transferStore = new TeamMemberTransferStore(store.db, appDataDirectory);
    transferStore.receive({ protocolVersion: 1, transferId, workspaceId, projectId: project.id,
      cardId: card.id, runId, memberId, deviceId: randomUUID(), baseCommit, headCommit,
      bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex'),
      changedPaths: ['feature.txt'], createdAt: new Date().toISOString() }, bundle);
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
        throw new Error('Member inbox smoke timed out: ' + label);
      };
      const selectValue = (element, value) => {
        if (!(element instanceof HTMLSelectElement)) throw new Error('Member inbox selector is missing.');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('change', { bubbles: true }));
      };
      selectValue(await wait(() => document.querySelector('#project-select'), 'project selector'), ${JSON.stringify(project.id)});
      const team = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
        .find((button) => button.getAttribute('aria-label') === 'Team'), 'team navigation');
      team.click();
      await wait(() => document.querySelector('.team-workspace-switches select'), 'team workspace switch');
      selectValue(document.querySelector('.team-workspace-switches select'), ${JSON.stringify(workspaceId)});
      const projectSelect = await wait(() => [...document.querySelectorAll('.team-workspace-switches select')]
        .find((select) => [...select.options].some((option) => option.value === ${JSON.stringify(project.id)})), 'team project switch');
      selectValue(projectSelect, ${JSON.stringify(project.id)});
      const inbox = await wait(() => document.querySelector('.team-member-review-inbox')?.textContent
        ?.includes('Review a teammate result') && document.querySelector('.team-member-review-inbox'), 'received owner inbox');
      const action = (name) => [...inbox.querySelectorAll('button')].find((button) => button.textContent?.trim() === name);
      action('Isoliert prüfen')?.click();
      await wait(() => inbox.querySelector('.team-member-review-diff-file') && action('Zur Übernahme vormerken'), 'imported diff', 1200)
        .catch((error) => { throw new Error(error.message + ': ' + inbox.textContent.slice(-1000)); });
      inbox.querySelector('.team-member-review-diff-file summary')?.click();
      await wait(() => inbox.querySelector('.team-member-review-diff-lines')?.textContent
        ?.includes('synthetic teammate result'), 'imported source line');
      action('Zur Übernahme vormerken').click();
      await wait(() => action('Git-Stand prüfen'), 'member integration queue');
      action('Git-Stand prüfen').click();
      await wait(() => action('Diff geprüft bestätigen') && !action('Diff geprüft bestätigen').disabled,
        'ready Git diff', 1200)
        .catch((error) => { throw new Error(error.message + ': ' + inbox.textContent.slice(-1600)); });
      if (inbox.querySelector('.team-member-review-script') || action('Geprüft übernehmen')) {
        throw new Error('Later integration steps appeared before the diff review.');
      }
      window.confirm = () => true;
      action('Diff geprüft bestätigen').click();
      await wait(() => inbox.textContent.includes('Diff-Prüfung: aktuell')
        && inbox.querySelector('.team-member-review-script') && action('npm run test:review starten')
        && !action('Git-Stand erneut prüfen')?.disabled, 'exact diff attestation and script preview', 1200)
        .catch((error) => { throw new Error(error.message + ': ' + inbox.textContent.slice(-1600)); });
      const script = inbox.querySelector('.team-member-review-script');
      if (!script.textContent.includes('node -e "process.exit(0)"')) throw new Error('Configured source script is not visible.');
      if (action('Geprüft übernehmen') || !inbox.textContent.includes('Integrationstest: offen')) {
        throw new Error('Owner could integrate before the explicit configured test.');
      }
      return { projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} };
    })().catch((error) => ({ smokeError: String(error?.stack ?? error) }))`);
    if ('smokeError' in outcome) throw new Error(outcome.smokeError);
    const screenshot = process.env.BRANCHLOOM_MEMBER_INTEGRATION_SCREENSHOT;
    if (screenshot) {
      const originalSize = window.getSize();
      try {
        window.setSize(1440, 900);
        await window.webContents.executeJavaScript(`(() => {
          document.querySelector('.team-member-review-inbox')?.scrollIntoView({ block: 'start' });
          return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        })()`);
        writeFileSync(screenshot, (await window.capturePage()).toPNG());
        process.stdout.write(`TEAM_MEMBER_INTEGRATION_SCREENSHOT=${screenshot}\n`);
      } finally { window.setSize(originalSize[0]!, originalSize[1]!); }
    }
    if (git(projectPath, 'rev-parse', 'HEAD') !== baseCommit ||
      (await window.webContents.executeJavaScript(`window.studio.integrationEvidence(${JSON.stringify(card.id)})`)).test !== null) {
      throw new Error('Owner inbox changed the host Git checkout or ran a test without consent.');
    }
  } finally {
    shell.openPath = openPath;
    // Windows may retain a Git handle until Electron exits. A cleanup failure
    // must not hide a more useful renderer or integration assertion.
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
    catch { /* Disposable smoke fixture; the temporary directory is swept by the OS. */ }
  }
}
