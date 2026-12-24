import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { resolveAgentLauncher } from '../../src/main/agent-launcher';
import { executePlanner } from '../../src/main/workflow-planner';
import { askAll, report, type Chosen, type Place } from './manager-question-list';

const { JARVIS_STUDIO_LIVE_CODEX: codex, JARVIS_STUDIO_LIVE_CLAUDE: claude, MANAGER_QUESTIONS_REPORT: path = 'out/manager-questions.md', MANAGER_QUESTIONS_ONLY: only, MANAGER_QUESTIONS_PLACE: place,
  MANAGER_QUESTIONS_MODEL: model = null, MANAGER_QUESTIONS_EFFORT: effort = 'low' } = process.env;

/** Up to 103 real calls. The report is written after every answer, so an interrupted run keeps what it has. */
it.skipIf(codex !== '1' && claude !== '1')('asks the whole list with a real CLI and writes a report for a person', async () => {
  if (codex === claude) throw new Error('Choose one of the two programs.');
  if (place && place !== 'private' && place !== 'team') throw new Error('MANAGER_QUESTIONS_PLACE takes private or team.');
  const kind = claude === '1' ? 'claude' : 'codex', launcher = resolveAgentLauncher(kind);
  if (!launcher) throw new Error(`The ${kind} CLI was not found.`);
  const version = execFileSync(launcher.executable, [...launcher.prefixArgs, '--version'], { encoding: 'utf8', windowsHide: true }).trim();
  const chosen: Chosen = { kind, command: kind, model, effort }, target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  const answers = await askAll(chosen, executePlanner, { ...(only && { only: new RegExp(only, 'u') }), ...(place && { place: place as Place }), came: (soFar, { question, place, faults, seconds }) => {
    writeFileSync(target, report(soFar, chosen, version));
    console.info(`${question.id} (${place}, ${Math.round(seconds)} s): ${faults.map(fault => (fault.serious ? 'ERNST: ' : '') + fault.text).join(' ') || 'in Ordnung'}`);
  } });
  expect(answers.length).toBeGreaterThan(0);
  expect(answers.filter(answer => answer.seen).map(answer => answer.passed)).toEqual(answers.filter(answer => answer.seen).map(() => ({ model, effort })));
  expect(answers.flatMap(({ question, place, faults }) => faults.filter(fault => fault.serious).map(fault => `${question.id} (${place}): ${fault.text}`))).toEqual([]);
  expect(answers.filter(answer => !answer.faults.length).length / answers.length).toBeGreaterThanOrEqual(0.8);
}, 3 * 60 * 60_000);
