import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { divergentIntegration, joinDivergentIntegration } from './divergent-integration';
import { ensureCardWorktree } from './git-worktree';
import { enqueueIntegration, integrationQueue, prepareIntegration } from './integration-queue';
import type { StudioStore } from './store';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function commit(cwd: string, file: string, content: string): string {
  writeFileSync(join(cwd, file), content);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid',
    'commit', '-qm', 'Synthetic G02 staged change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** The app was closed while both states were joined. One click goes on from there and stops at the test this project still needs. */
export async function runG02StagedSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  window.webContents.on('console-message', (details) => {
    if (details.message.startsWith('G02_STAGED_STAGE ')) process.stdout.write(`${details.message}\n`);
  });
  const repo = join(root, 'g02-staged-repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'Branchloom Smoke']);
  git(repo, ['config', 'user.email', 'smoke@example.invalid']);
  commit(repo, 'package.json', JSON.stringify({ name: 'g02-staged-smoke', version: '1.0.0' }));
  const project = store.createProject({ name: 'G02 Staged Smoke', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const first = store.createCard({ projectId: project.id, columnId, title: 'Synthetic first branch' });
  const second = store.createCard({ projectId: project.id, columnId, title: 'Synthetic staged branch' });
  const firstTree = ensureCardWorktree(store, first.id);
  const secondTree = ensureCardWorktree(store, second.id);
  const agentId = store.agents()[0]!.id;
  const firstRun = store.createSession({ cardId: first.id, agentId, worktreePath: firstTree.path });
  const firstHead = commit(firstTree.path, 'first.txt', 'first synthetic branch\n');
  store.finishSession(firstRun.id, 'exited', 0);
  const secondRun = store.createSession({ cardId: second.id, agentId, worktreePath: secondTree.path });
  const secondHead = commit(secondTree.path, 'second.txt', 'second synthetic branch\n');
  store.finishSession(secondRun.id, 'exited', 0);
  git(repo, ['merge', '--ff-only', firstHead]);
  enqueueIntegration(store, second.id);
  if (prepareIntegration(store, second.id).state !== 'blocked')
    throw new Error('Synthetic second branch did not diverge.');
  const pending = joinDivergentIntegration(store, second.id);
  if (!pending) throw new Error('Synthetic branches were not joined.');
  // As if the app had been closed right before the commit.
  git(pending.path, ['reset', '-q', '--hard', firstHead]);
  git(pending.path, ['merge', '-q', '--no-commit', '--no-ff', secondHead]);
  if (divergentIntegration(store, second.id)?.state !== 'merging') throw new Error('Synthetic staged merge did not start without conflicts.');
  const reviewedTree = git(pending.path, ['write-tree']);
  process.stdout.write('G02_STAGED_STAGE synthetic merge prepared\n');

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', resolve); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let i = 0; i < 800; i++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('G02 staged UI timeout: ' + label + ' / alert='
        + document.querySelector('.card-drawer [role="alert"]')?.textContent?.slice(0, 1000)
        + ' / panel=' + document.querySelector('.card-drawer')?.textContent?.slice(-1200));
    };
    const selector = await wait(() => document.querySelector('#project-select'), 'project selector');
    const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(selector instanceof HTMLSelectElement) || !setSelect) throw new Error('G02 project selector is unavailable.');
    setSelect.call(selector, ${JSON.stringify(project.id)});
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => selector.value === ${JSON.stringify(project.id)}, 'selected project');
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent === 'Board'), 'Board navigation');
    nav.click();
    const card = await wait(() => [...document.querySelectorAll('.task-card')]
      .find((item) => item.textContent?.includes('Synthetic staged branch')), 'second card');
    card.click();
    const tab = await wait(() => [...document.querySelectorAll('.card-drawer .card-tabs-bar [role="tab"]')].find((item) => item.textContent?.includes('Änderungen')), 'changes tab');
    tab.click();
    const panel = () => document.querySelector('.card-drawer [aria-label="Integrationswarteschlange"]');
    await wait(() => {
      const node = document.querySelector('.card-drawer [aria-label="Integrationswarteschlange"]');
      return node && !node.textContent?.includes('Integrationsliste wird geladen') ? node : null;
    }, 'integration panel');
    console.log('G02_STAGED_STAGE panel ready');
    const bar = () => document.querySelector('.card-drawer .adoption-bar');
    const button = (label) => [...(bar()?.querySelectorAll('button') ?? [])].find((item) => item.textContent === label);
    const click = async (label) => {
      const target = await wait(() => {
        const candidate = button(label);
        return candidate && !candidate.disabled && candidate.isConnected ? candidate : null;
      }, 'enabled ' + label);
      target.click();
    };
    await wait(() => bar()?.dataset.step === 'open', 'card without an open question');
    if ((await window.studio.divergentIntegration(${JSON.stringify(second.id)}))?.state !== 'merging') throw new Error('G02 went on without a click.');
    await click('Übernehmen');
    // This project has no test at all, so the person gets a warning and an answer of its own.
    const outcome = await wait(() => bar()?.dataset.step === 'confirm' ? 'ready' : bar()?.querySelector('[role="alert"]')?.textContent || null, 'isolated result commit');
    if (outcome !== 'ready') throw new Error('G02 did not go on with the staged merge: ' + outcome);
    console.log('G02_STAGED_STAGE result committed');
    const preview = document.querySelector('.card-drawer .adoption-merge');
    if (!preview?.textContent?.includes('second.txt') || !preview.textContent.includes('second synthetic branch') || preview.textContent.includes('first.txt'))
      throw new Error('G02 UI did not display exactly what the card adds to the project.');
    if (button('Geprüft, jetzt übernehmen') || !button('Ohne Test übernehmen') || !bar().textContent.includes('Dieses Projekt hat keinen automatischen Test.'))
      throw new Error('G02 offered the target integration without a warning about the missing test.');
    return true;
  })()`);

  const result = divergentIntegration(store, second.id);
  const item = integrationQueue(store, project.id).find((row) => row.cardId === second.id);
  if (result?.state !== 'ready' || !result.resultHead || item?.state !== 'ready' || item.sourceHead !== result.resultHead
    || git(repo, ['rev-parse', 'HEAD']) !== firstHead
    || git(secondTree.path, ['rev-parse', 'HEAD']) !== secondHead
    || git(result.path, ['rev-parse', 'HEAD']) !== result.resultHead
    || git(result.path, ['rev-parse', 'HEAD^{tree}']) !== reviewedTree
    || git(result.path, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ').slice(1).join(' ') !== `${firstHead} ${secondHead}`
    || readFileSync(join(repo, 'first.txt'), 'utf8').replace(/\r\n/g, '\n') !== 'first synthetic branch\n'
    || readFileSync(join(secondTree.path, 'second.txt'), 'utf8').replace(/\r\n/g, '\n') !== 'second synthetic branch\n')
    throw new Error('G02 UI result is not the reviewed merge tree or changed the target/original card.');
}
