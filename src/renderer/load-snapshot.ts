import type { ProjectSnapshot } from '../shared/types';

/** Loads a project every few seconds and with every event of an agent. The text of an ended run hardly ever changes, so it stays here from `last`
 * and only comes again when something was added. Together the texts of 200 runs can be 40 million characters. */
export async function loadSnapshot(projectId: string, last: ProjectSnapshot | null): Promise<ProjectSnapshot> {
  const ended = last?.project.id === projectId ? last.sessions.filter(run => run.state !== 'running') : [];
  if (!ended.length) return window.studio.snapshot(projectId);
  const { heldOutputs = [], ...next } = await window.studio.snapshot(projectId, Object.fromEntries(ended.map(run => [run.id, run.lastOutputAt ?? null])));
  const held = new Set(heldOutputs), texts = new Map(ended.map(run => [run.id, run.output]));
  return { ...next, sessions: next.sessions.map(run => held.has(run.id) ? { ...run, output: texts.get(run.id)! } : run) };
}
