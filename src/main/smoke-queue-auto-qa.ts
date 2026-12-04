import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardQaReports } from './card-qa';
import { saveDevEnvironmentProfile, type DevEnvironmentRunner } from './dev-environment';
import { ensureCardWorktree } from './git-worktree';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from './integration-evidence';
import { advanceAutomaticIntegrations, enqueueIntegration, integrationQueue, prepareIntegration, setIntegrationPolicy } from './integration-queue';
import { queueAutoQaCurrent, runAutomaticQueueQa } from './queue-auto-qa';
import type { StudioStore } from './store';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function commit(cwd: string, file: string, contents: string): string {
  writeFileSync(join(cwd, file), contents);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=branchloom-smoke@example.invalid',
    'commit', '-qm', 'Synthetic QA fixture']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** The real Electron BrowserWindow checks one managed preview before a reviewed automatic fast-forward. */
export async function runQueueAutoQaSmoke(store: StudioStore, runner: DevEnvironmentRunner, dataDirectory: string): Promise<void> {
  const repo = join(dataDirectory, 'queue-auto-qa-project');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  writeFileSync(join(repo, 'preview.cjs'), `const http = require('node:http');
const port = Number(process.argv[2]);
const host = process.argv[3];
http.createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><html><head><title>Branchloom queue QA smoke</title></head><body><main><h1>BRANCHLOOM_QUEUE_QA_READY</h1></main></body></html>');
}).listen(port, host);
`);
  commit(repo, 'package.json', JSON.stringify({ name: 'branchloom-queue-auto-qa-smoke', version: '1.0.0',
    scripts: { verify: 'node -e "process.stdout.write(\'QUEUE_QA_TEST_OK\\n\')"' } }));
  git(repo, ['add', '--', 'preview.cjs']);
  git(repo, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=branchloom-smoke@example.invalid',
    'commit', '-qm', 'Synthetic local preview']);

  const project = store.createProject({ name: 'Synthetic queue QA', path: repo });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Synthetic checked change' });
  const tree = ensureCardWorktree(store, card.id);
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id, worktreePath: tree.path });
  const sourceHead = commit(tree.path, 'feature.txt', 'synthetic feature\n');
  store.finishSession(session.id, 'exited', 0);
  const originalHead = git(repo, ['rev-parse', 'HEAD']);
  enqueueIntegration(store, card.id);
  if (prepareIntegration(store, card.id).state !== 'ready') throw new Error('The synthetic change was not ready to integrate.');
  setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
  saveDevEnvironmentProfile(store, { projectId: project.id, executable: 'node', args: ['preview.cjs', '{port}', '127.0.0.1'],
    healthPath: '/', healthMarker: 'BRANCHLOOM_QUEUE_QA_READY' });
  store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
  store.setQueueAutoQa({ projectId: project.id, enabled: true, confirm: true });
  setIntegrationPolicy(store, { projectId: project.id, mode: 'automatic', confirm: true });
  const templateCard = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Synthetic template' });
  const template = store.createWorkflow({ projectId: project.id, name: 'Synthetic route', cardIds: [templateCard.id],
    steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: store.agents()[0]!.id, requireApproval: false }] });
  store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
    activeWorkflowId: null, pauseReason: null });
  const workflow = store.claimQueueCard(project.id, card.id, template.id);
  attestIntegrationReview(store, { cardId: card.id, confirm: true });
  const test = await runIntegrationTest(store, card.id);
  if (test.state !== 'passed' || !test.current) throw new Error('The synthetic npm test did not pass.');
  if (advanceAutomaticIntegrations(store).length || git(repo, ['rev-parse', 'HEAD']) !== originalHead
    || !integrationQueue(store, project.id)[0]?.reason?.includes('queue browser QA receipt'))
    throw new Error('The automatic integration did not wait for browser QA.');

  try {
    await runAutomaticQueueQa(store, runner, project.id, workflow.id, card.id);
    const report = cardQaReports(store, card.id)[0];
    if (!report || report.status !== 'passed' || report.pageCheck !== 'complete' || !report.screenshotAvailable
      || report.gitEvidence?.startHead !== sourceHead || report.gitEvidence?.endHead !== sourceHead
      || runner.card(card.id)?.state !== 'stopped' || !queueAutoQaCurrent(store, project.id, workflow.id, card.id))
      throw new Error('The real Electron browser QA did not leave a matching saved receipt and stopped preview.');
    const integrated = advanceAutomaticIntegrations(store);
    if (integrated.length !== 1 || integrated[0]?.state !== 'integrated'
      || integrated[0]?.approvalMode !== 'automatic' || git(repo, ['rev-parse', 'HEAD']) !== sourceHead)
      throw new Error('The reviewed and tested card was not integrated after browser QA.');
  } finally {
    const preview = runner.card(card.id);
    if (preview?.state === 'ready' || preview?.state === 'starting') runner.stop(preview.id);
  }
}
