import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { ensureCardWorktree } from './git-worktree';
import { integrationQueue } from './integration-queue';
import type { DivergentIntegration } from '../shared/divergent-integration';
import { divergentIntegration } from './divergent-integration';
import { integrationEvidence } from './integration-evidence';
import { StudioStore } from './store';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function commit(cwd: string, file: string, content: string): string {
  writeFileSync(join(cwd, file), content);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic G02 change']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** A separate hidden-window smoke avoids making the broad app smoke a Git integration test. */
export async function runG02VisibleSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const repo = join(root, 'g02-repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'Branchloom Smoke']);
  git(repo, ['config', 'user.email', 'smoke@example.invalid']);
  commit(repo, 'package.json', JSON.stringify({ name: 'g02-smoke', version: '1.0.0',
    scripts: { verify: 'node -e "process.stdout.write(\'G02_TEST_OK\\n\')"' } }));
  const project = store.createProject({ name: 'G02 Integration Smoke', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const doneId = store.snapshot(project.id).columns.find((column) => column.name === 'Done')!.id;
  const first = store.createCard({ projectId: project.id, columnId, title: 'G02 Login' });
  const second = store.createCard({ projectId: project.id, columnId, title: 'G02 Navigation' });
  const agentId = store.agents()[0]!.id;
  const firstTree = ensureCardWorktree(store, first.id);
  const secondTree = ensureCardWorktree(store, second.id);
  const firstSession = store.createSession({ cardId: first.id, agentId, worktreePath: firstTree.path });
  const firstHead = commit(firstTree.path, 'login.txt', 'synthetic login\n');
  store.finishSession(firstSession.id, 'exited', 0);
  const secondSession = store.createSession({ cardId: second.id, agentId, worktreePath: secondTree.path });
  const secondHead = commit(secondTree.path, 'navigation.txt', 'synthetic navigation\n');
  store.finishSession(secondSession.id, 'exited', 0);

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const attempt = await window.webContents.executeJavaScript(`(async () => {
    const wait = async (condition, label, attempts = 500) => {
      for (let i = 0; i < attempts; i++) {
        const value = await condition();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('G02 UI timeout: ' + label + ' / alert=' + document.querySelector('.card-drawer [role="alert"]')?.textContent?.slice(0, 300)
        + ' / bar=' + bar()?.dataset.step + ': ' + bar()?.textContent
        + ' / queue=' + document.querySelector('.card-drawer [aria-label="Integrationswarteschlange"]')?.textContent?.slice(-1600));
    };
    const currentPanel = () => document.querySelector('.card-drawer [aria-label="Integrationswarteschlange"]');
    const button = (_panel, label) => [...(currentPanel()?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes(label));
    const click = async (panel, label) => {
      const target = await wait(() => {
        const candidate = button(panel, label);
        return candidate && !candidate.disabled && candidate.isConnected ? candidate : null;
      }, 'enabled ' + label, 400);
      target.click();
    };
    // The way of a card into the project: one bar, one next step, and no question in a window of its own.
    const bar = () => document.querySelector('.card-drawer .adoption-bar');
    const step = (kind, label, attempts) => wait(() => bar()?.dataset.step === kind ? bar() : null, label, attempts);
    const next = async (label) => {
      const target = await wait(() => [...(bar()?.querySelectorAll('button') ?? [])].find((item) => item.textContent === label && !item.disabled), 'next step ' + label);
      target.click();
    };
    window.confirm = (message) => { throw new Error('G02 asked in a window of its own: ' + message); };
    const queueRow = async (cardId) => (await window.studio.integrationQueue(${JSON.stringify(project.id)})).find((item) => item.cardId === cardId);
    await wait(() => document.querySelector('#project-select'), 'project selector');
    const select = document.querySelector('#project-select');
    const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (!(select instanceof HTMLSelectElement) || !setSelect) throw new Error('G02 project selector is unavailable.');
    setSelect.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => select.value === ${JSON.stringify(project.id)}, 'selected project');
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find((item) => item.querySelector('.nav-label')?.textContent === 'Board'), 'Board navigation');
    nav.click();
    const openCard = async (title) => {
      const card = await wait(() => [...document.querySelectorAll('.task-card')].find((item) => item.textContent?.includes(title)), title + ' card');
      card.click();
      const tab = await wait(() => [...document.querySelectorAll('.card-drawer .card-tabs-bar [role="tab"]')].find((item) => item.textContent?.includes('Änderungen')), title + ' changes tab');
      tab.click();
      return await wait(() => document.querySelector('.card-drawer [aria-label="Integrationswarteschlange"]'), title + ' integration panel');
    };
    let panel = await openCard('G02 Login');
    await wait(() => currentPanel() && !currentPanel().textContent?.includes('Integrationsliste wird geladen'), 'queue loaded');
    await click(panel, 'Diese Karte vormerken');
    await wait(() => currentPanel()?.textContent?.includes('Wartet'), 'queued card');
    document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
    await wait(() => !document.querySelector('.card-drawer'), 'closed first card before queuing peer');
    panel = await openCard('G02 Navigation');
    await wait(() => currentPanel() && !currentPanel().textContent?.includes('Integrationsliste wird geladen'), 'peer queue loaded');
    await click(panel, 'Diese Karte vormerken');
    await wait(async () => {
      const rows = await window.studio.integrationQueue(${JSON.stringify(project.id)});
      return rows.length === 2 && rows[0]?.cardId === ${JSON.stringify(first.id)}
        && rows[1]?.cardId === ${JSON.stringify(second.id)} ? rows : null;
    }, 'two finished cards queued in order');
    document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
    await wait(() => !document.querySelector('.card-drawer'), 'closed peer card before first review');
    panel = await openCard('G02 Login');
    await wait(() => currentPanel() && !currentPanel().textContent?.includes('Integrationsliste wird geladen'), 'first queue reloaded');
    const script = currentPanel()?.querySelector('input[placeholder="test"]');
    const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!(script instanceof HTMLInputElement) || !setInput) throw new Error('G02 project script setting is missing.');
    setInput.call(script, 'verify');
    script.dispatchEvent(new Event('input', { bubbles: true }));
    await click(panel, 'Testskript speichern');
    await wait(async () => (await window.studio.integrationEvidence(${JSON.stringify(first.id)})).configuredScript === 'verify', 'configured test');
    const diff = await wait(() => document.querySelector('.review-diff')?.textContent?.includes('login.txt') ? document.querySelector('.review-diff') : null, 'visible source diff');
    if (!(bar().compareDocumentPosition(diff) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('G02 way into the project is not above the changes.');
    await next('Übernehmen');
    await step('confirm', 'passing test evidence', 1200);
    if (!bar().textContent.includes('„npm run verify“ ist bestanden.')) throw new Error('G02 did not name the test that passed.');
    const result = await window.studio.integrationEvidence(${JSON.stringify(first.id)});
    if (result.review || result.test?.state !== 'passed' || !result.test.current || !result.test.outputTail.includes('G02_TEST_OK')) throw new Error('G02 test evidence was not stored or a review was assumed.');
    if ((await queueRow(${JSON.stringify(first.id)}))?.state !== 'ready') throw new Error('G02 merged before the confirmation.');
    await next('Geprüft, jetzt übernehmen');
    await step('done', 'visible manual merge result');
    const merged = await queueRow(${JSON.stringify(first.id)});
    if (merged?.state !== 'integrated' || merged.approvalMode !== 'manual' || merged.integratedHead !== ${JSON.stringify(firstHead)}) throw new Error('G02 merge committed a different source head.');
    if (!(await window.studio.integrationEvidence(${JSON.stringify(first.id)})).review) throw new Error('G02 merged without a stored review.');
    document.querySelector('.card-drawer button[aria-label="Karte schließen"]')?.click();
    await wait(() => !document.querySelector('.card-drawer'), 'closed first card');
    // Its result is in the project, so the board shows it as finished. Well before the board reads itself again after 15 seconds.
    const finished = (id) => wait(() => document.getElementById('board-card-' + id)?.closest('[data-column-id]')?.dataset.columnId === ${JSON.stringify(doneId)}, 'finished card on the board', 100);
    await finished(${JSON.stringify(first.id)});
    panel = await openCard('G02 Navigation');
    await wait(() => currentPanel() && !currentPanel().textContent?.includes('Integrationsliste wird geladen'), 'second queue loaded');
    await wait(async () => {
      const rows = await window.studio.integrationQueue(${JSON.stringify(project.id)});
      return rows[0]?.state === 'integrated' && rows[1]?.state === 'queued' ? true : null;
    }, 'first integrated while peer still queued');
    await next('Übernehmen');
    await step('confirm', 'joined and tested result', 1200);
    const abandoned = await window.studio.divergentIntegration(${JSON.stringify(second.id)});
    // Stepping back frees the line, leaves Git alone and takes the prepared folder along.
    await next('Abbrechen');
    await wait(async () => !await queueRow(${JSON.stringify(second.id)}), 'second card out of the line');
    if (await window.studio.divergentIntegration(${JSON.stringify(second.id)})) throw new Error('G02 kept an attempt nobody wants.');
    await next('Übernehmen');
    await step('confirm', 'result joined again', 1200);
    const resultsToggle = await wait(() => currentPanel()?.querySelector('.integration-results > summary'), 'result folder toggle');
    resultsToggle.click();
    const results = await wait(() => {
      const element = currentPanel()?.querySelector('.integration-results-body');
      return element?.textContent?.includes('G02 Login') && element.textContent.includes('G02 Navigation')
        && element.textContent.includes('Commit im aktuellen Ziel nachweisbar') ? element : null;
    }, 'visible merged and blocked result folder');
    if (!results.textContent.includes('Review belegt') || !results.textContent.includes('Test bestanden (verify)'))
      throw new Error('G02 result folder omitted matching review or test evidence.');
    const attempt = await window.studio.divergentIntegration(${JSON.stringify(second.id)});
    if (attempt?.state !== 'ready' || attempt.path === abandoned.path) throw new Error('G02 did not join both states again in a new folder.');
    const proof = await window.studio.integrationEvidence(${JSON.stringify(second.id)});
    if (proof.review || proof.test?.state !== 'passed' || !proof.test.current || proof.test.sourceHead !== attempt.resultHead || !proof.test.outputTail.includes('G02_TEST_OK'))
      throw new Error('G02 second result has no test of its own.');
    if (!document.querySelector('.card-drawer .adoption-merge')?.textContent?.includes('navigation.txt')) throw new Error('G02 hides the merged change at the confirmation.');
    await next('Geprüft, jetzt übernehmen');
    await step('done', 'second visible integration', 400);
    const rows = await window.studio.integrationQueue(${JSON.stringify(project.id)});
    if (rows.length !== 2 || rows.some((row) => row.state !== 'integrated')) throw new Error('G02 did not adopt both cards one after the other.');
    await finished(${JSON.stringify(second.id)});
    return attempt;
  })()`) as DivergentIntegration;

  const rows = integrationQueue(store, project.id);
  const secondProof = integrationEvidence(store, second.id);
  if (rows.find((item) => item.cardId === first.id)?.state !== 'integrated'
    || rows.find((item) => item.cardId === second.id)?.state !== 'integrated'
    || !attempt.resultHead
    || attempt.originalSourceHead !== secondHead || attempt.targetHead !== firstHead
    || rows.find((item) => item.cardId === second.id)?.integratedHead !== attempt.resultHead
    || secondProof.review?.sourceHead !== attempt.resultHead || secondProof.test?.sourceHead !== attempt.resultHead
    || secondProof.test?.state !== 'passed' || git(repo, ['rev-parse', 'HEAD']) !== attempt.resultHead
    || git(repo, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ').slice(1).join(' ') !== `${firstHead} ${secondHead}`
    || git(secondTree.path, ['rev-parse', 'HEAD']) !== secondHead
    || readFileSync(join(repo, 'login.txt'), 'utf8').replace(/\r\n/g, '\n') !== 'synthetic login\n'
    || readFileSync(join(repo, 'navigation.txt'), 'utf8').replace(/\r\n/g, '\n') !== 'synthetic navigation\n'
    || readFileSync(join(secondTree.path, 'navigation.txt'), 'utf8').replace(/\r\n/g, '\n') !== 'synthetic navigation\n') {
    throw new Error('G02 sequential Git outcome or second review/test evidence does not match the visible queue.');
  }
  // The folders of both attempts go by themselves, and with them their branches.
  const leftovers = () => divergentIntegration(store, second.id) !== null || git(repo, ['branch', '--list', 'branchloom/integration-*']) !== ''
    || readdirSync(join(store.worktreeBase, project.id)).some(name => name.includes('integration-'));
  for (let tries = 0; leftovers(); tries++) {
    if (tries > 200) throw new Error('G02 left a folder of a finished integration behind.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const reopened = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const restored = integrationQueue(reopened, project.id);
    if (restored.length !== 2 || restored.some((item) => item.state !== 'integrated')
      || restored[1]?.integratedHead !== attempt.resultHead
      || integrationEvidence(reopened, second.id).test?.state !== 'passed'
      || git(repo, ['rev-parse', 'HEAD']) !== attempt.resultHead)
      throw new Error('G02 repeated or lost the second integration after SQLite restart.');
  } finally { reopened.close(); }
}
