import { spawnSync } from 'node:child_process';
import { extname } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import type { CardDisclosureCategory, CardDisclosureSummary } from '../shared/card-disclosure-check';

/** Reuse the team transfer checks. Nothing from Git, including paths, may leave this worker. */
async function inspect(): Promise<CardDisclosureSummary> {
  // Node's source tests and the packaged application run adjacent .ts and .js modules respectively.
  const scanner: typeof import('./team-member-content-scan') =
    await import('./team-member-content-scan' + extname(process.argv[1]!));
  const input = workerData as Parameters<typeof scanner.scanTeamMemberCommittedContent>[0];
  const scan = scanner.scanTeamMemberCommittedContent(input);
  const counts = new Map<CardDisclosureCategory, number>();
  const add = (category: CardDisclosureCategory) => counts.set(category, (counts.get(category) ?? 0) + 1);
  for (const { category } of scan.blockers) {
    add(category === 'credential' || category === 'sensitive-path' ? category : 'unreadable');
  }
  for (let index = 0; index < scan.unreadable; index += 1) add('unreadable');

  // Commit messages and identities live outside the blobs. Treat the bounded log as one source.
  const log = spawnSync('git', ['--no-pager', ...scanner.gitPathOptions, '-c', 'core.fsmonitor=false', 'log', '--no-show-signature',
    '--format=%B%x00%an%x00%ae%x00%cn%x00%ce%x00', input.baseCommit + '..' + input.headCommit, '--'], {
    cwd: input.worktreePath, encoding: 'buffer', windowsHide: true, timeout: 3_000, maxBuffer: 256 * 1024,
  });
  if (log.error || log.status !== 0 || !log.stdout?.length) add('unreadable');
  else {
    try {
      if (scanner.containsKnownCredential(new TextDecoder('utf-8', { fatal: true }).decode(log.stdout))) add('metadata');
    } catch { add('unreadable'); }
  }
  return {
    state: counts.has('unreadable') ? 'incomplete' : counts.size ? 'warning' : 'clear',
    scannedBlobs: scan.scannedBlobs,
    findings: Array.from(counts, ([category, count]) => ({ category, count })),
  };
}

void inspect().then(summary => parentPort!.postMessage(summary)).catch(() => { process.exitCode = 1; });
