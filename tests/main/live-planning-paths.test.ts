import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { executePlanner, type PlannerExecutor } from '../../src/main/workflow-planner';
import { live, liveCommand } from './live-program';
import { planningPaths, planningProject, type Profile } from './planning-paths';

const { PLANNING_PATHS_REPORT: path = 'out/planning-paths.md', PLANNING_PATHS_ONLY: only = '',
  PLANNING_PATHS_MODEL: model = null, PLANNING_PATHS_EFFORTS: efforts = 'low' } = process.env;

/** One real call for each path and level. A path counts only when the app could use the structured answer. */
it.skipIf(!live)('gets a usable answer on every planning path from a real CLI', async () => {
  const command = liveCommand();
  const target = resolve(path), rows: string[] = [], failed: string[] = [];
  mkdirSync(dirname(target), { recursive: true });
  for (const effort of efforts.split(',').map(value => value.trim() as Profile['effort'])) for (const [name, ask] of Object.entries(planningPaths).filter(([name]) => name.includes(only))) {
    let passed = '';
    const executor: PlannerExecutor = call => {
      const option = (flag: string) => call.args[call.args.indexOf(flag, 1) + 1];
      const level = call.args.includes('--effort') ? option('--effort') : call.args.includes('--config') ? option('--config')!.split('"')[1] : 'Standard';
      passed = `${call.args.includes('--model') ? option('--model') : 'Standard des Programms'} · ${level}`;
      return executePlanner(call);
    };
    const started = Date.now();
    // With a standard profile of Codex the design conversation takes an isolated path of its own, but only when nothing replaces the executor.
    const isolated = command === 'codex' && name === 'design-discussion.ts';
    const problem = await ask(planningProject({ kind: command, command, model, effort }), isolated ? executePlanner : executor).then(() => '', reason => String(reason));
    if (problem) failed.push(`${name} (${effort}): ${problem}`);
    rows.push(`| ${name} | ${model ?? 'Standard des Programms'} · ${effort} | ${isolated ? 'eigener Weg, hier nicht sichtbar' : passed || 'nichts gestartet'} | ${Math.round((Date.now() - started) / 1000)} s | ${problem.replace(/[|\n]/gu, ' ') || 'verwertbar'} |`);
    writeFileSync(target, [`# Planungswege mit ${command === 'claude' ? 'Claude Code' : 'Codex'}`, '', 'Alles in diesen Projekten ist erfunden.', '', '| Weg | Gewählt | Übergeben | Dauer | Antwort |', '| --- | --- | --- | --- | --- |', ...rows, ''].join('\n'));
    console.info(rows.at(-1));
  }
  expect(rows.length).toBeGreaterThan(0);
  expect(failed).toEqual([]);
}, 2 * 60 * 60_000);
