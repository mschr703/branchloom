import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveAgentLauncher } from '../../src/main/agent-launcher';
import { teamAgentContext } from '../../src/main/team-agent-bridge';
import { joinTarget } from '../../src/shared/team-join-point';
import { jointMessage } from '../../src/shared/team-joint-messages';
import { fixture } from './team-joint-fixture';

// Explicit acceptance only. Two independent CLI calls see synthetic geometry, never a user's files.
// The harness captures each response as that member's file and exercises the normal proof and joint checkout.
it.skipIf(process.env.BRANCHLOOM_LIVE_JOIN !== '1').each([
  { trackStart: 75, trackEnd: 31, passed: true },
  { trackStart: 77, trackEnd: 33, passed: false },
])('compares two independent Codex measurements with track starting at x=$trackStart and agreement at x=31', async ({ trackStart, trackEnd, passed }) => {
  const launcher = resolveAgentLauncher('codex');
  if (!launcher) throw Error('This manual acceptance needs an authenticated Codex CLI.');
  const point = { unit: 'stud' as const, x: 31, y: 1, z: 8, heading: 90, width: 5, height: 6 };
  let calls = 0;
  const f = await fixture(true, undefined, { point, measure: async (group, id) => {
    const work = mkdtempSync(join(tmpdir(), 'branchloom-measure-'));
    const output = join(work, 'reading.json');
    try {
      const first = group.check!.mappingCardId === id;
      const shape = first ? 'station begins at x=5 and extends 26 studs towards +X' :
        `track begins at x=${trackStart} and extends 44 studs towards -X`;
      const context = teamAgentContext(group, id, false, true);
      const target = joinTarget(group.check!, first ? 'mapping' : 'records');
      expect(target).toEqual({ ...point, heading: first ? 90 : 270 });
      expect(context).toContain(JSON.stringify(target));
      expect(context).not.toContain('Own recordsFile');
      expect(context).not.toContain('Own mappingFile');
      const request = [
        'This is a read-only measurement exercise. Use only the synthetic dimensions here. No tools.',
        'Calculate the terminal center and outward heading from your start, not from the expected point.',
        'Your ' + shape + '. It runs level, vertical interval -2 to 4, transverse interval z=5.5 to 10.5.',
        'Use Y up, 0 degrees = +Z and 90 degrees = +X. Use the job definition below as context only.',
        context,
        'Return just one JSON object with your actual measured values. The test harness handles file output and sharing.',
      ].join('\n');
      await new Promise<void>((resolve, reject) => {
        const job = execFile(launcher.executable, [...launcher.prefixArgs, 'exec', '--ignore-user-config', '--ephemeral',
        '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'model_reasoning_effort="low"',
        '--output-last-message', output, '-'], { cwd: work, windowsHide: true, timeout: 110_000 },
        error => error ? reject(new Error('CLI measurement failed.')) : resolve());
        job.stdin?.end(request);
      });
      const data = readFileSync(output, 'utf8').trim();
      // Only the geometry moved. Copying the contract must fail the second case.
      expect(JSON.parse(data)).toEqual({ ...target, x: first ? 31 : trackEnd });
      calls++;
      return data;
    } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }); }
  } });
  expect(calls).toBe(2);
  const original = await f.checkout();
  const status = () => execFileSync('git', ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--untracked-files=all'],
    { cwd: original, windowsHide: true, encoding: 'utf8' });
  const before = status();
  const { groups } = await f.owner.remote.teamManagerCoordination(f.project);
  const group = groups.find(item => item.groupId === f.request.groupId)!;
  expect(group).toMatchObject({ revision: f.request.revision, check: f.check, state: passed ? 'passed' : 'failed' });
  for (const { run } of [f.shop, f.inventory]) {
    expect(group.runs.find(item => item.cardId === run.cardId)).toMatchObject({ runId: run.id, state: 'finished' });
  }
  if (passed) {
    const result = await f.owner.local.build(await f.both());
    expect(result.fieldTest).toMatchObject({ kind: 'join-point', passed: true });
    expect(result.files).toHaveLength(2);
    expect(result.files.find(file => file.path === 'station.json')?.excerpt).toBe(f.shop.body);
    expect(result.files.find(file => file.path === 'track.json')?.excerpt).toBe(f.inventory.body);
  } else {
    // The coordinator compares both receipts before letting either member share a file.
    expect(group.detail).toMatch(/Gegenseite.*weichen vom vereinbarten Anschluss ab/);
    await expect(f.both()).rejects.toThrow(jointMessage.conflict);
    expect(f.serverStore.db.prepare('SELECT 1 FROM team_joint_contributions').all()).toEqual([]);
    expect(f.serverStore.db.prepare('SELECT 1 FROM team_joint_reports').all()).toEqual([]);
  }
  for (const [name, side] of [['station.json', f.shop], ['track.json', f.inventory]] as const) {
    expect(readFileSync(side.file, 'utf8')).toBe(side.body);
    expect(existsSync(join(original, name))).toBe(false);
  }
  expect(status()).toBe(before);
}, 300_000);
