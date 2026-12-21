import type { BugReplayResult, BugScenario } from '../shared/bug-replay';
import type { Card } from '../shared/types';

export type VerifierCard = Pick<Card, 'projectId' | 'id' | 'updatedAt'>;
export type ScenarioRuns = Record<string, BugReplayResult[]>;

/** Snapshot on explicit request. No agent, browser, or test process starts here. */
export async function inspectCardChecks({ projectId, id, updatedAt }: VerifierCard) {
  const [library, proof, history, worktree, evidence, profile] = await Promise.all([
    window.studio.customRoles({ projectId, action: 'list' }),
    window.studio.cardProofReview(id),
    window.studio.taskRevisionHistory({ projectId, cardId: id }),
    window.studio.reviewCardWorktree(id),
    window.studio.integrationEvidence(id),
    window.studio.devEnvironmentProfile(projectId),
  ]);
  if (worktree && worktree.cardId !== id) throw new Error();
  const test = evidence.test;
  const source = worktree?.sourceHead;
  const clean = !!source && !worktree?.sourceStatus.length;
  const integration = !test ? 'missing'
    : !clean || worktree?.targetStatus.length || !test.current || test.cardId !== id ||
      test.sourceHead !== source || test.targetHead !== worktree?.targetHead || test.scriptName !== evidence.configuredScript ? 'stale'
    : test.state !== 'passed' ? test.state
    : test.exitCode === 0 && test.endedAt ? 'passed' : 'missing';
  return {
    id, projectId, updatedAt, checkedAt: Date.now(), revision: history.contentRevision,
    profile: profile?.fingerprint, source, clean,
    target: worktree?.targetHead, integration, proof, roles: library.roles.filter(role => role.mode === 'required'),
  } as const;
}

export type CardChecksSnapshot = Awaited<ReturnType<typeof inspectCardChecks>>;

export function replayStatus(checks: CardChecksSnapshot, scenario: BugScenario, run?: BugReplayResult) {
  if (scenario.cardRevision !== checks.revision) return 'historical';
  if (!checks.profile || scenario.environmentProfile !== checks.profile) return 'profile';
  if (!run) return 'missing';
  if (run.scenarioId !== scenario.id || run.cardId !== checks.id || run.projectId !== checks.projectId) return 'stale';
  if (run.status !== 'passed') return run.status;
  const git = run.gitEvidence;
  return checks.clean && git?.scope === 'card-worktree' && git.state === 'clean' &&
    git.startHead === checks.source && git.endHead === checks.source ? 'passed' : 'stale';
}

/** Advisory single-card checks. Only the main process can authorize adoption. */
export function cardRequirements(checks: CardChecksSnapshot, scenarios: BugScenario[], runs: ScenarioRuns) {
  const current = scenarios.filter(scenario => scenario.cardRevision === checks.revision &&
    checks.profile && scenario.environmentProfile === checks.profile);
  const passed = current.filter(scenario => replayStatus(checks, scenario, runs[scenario.id]?.[0]) === 'passed').length;
  const tools = new Set(checks.roles.flatMap(role => role.tools));
  const met = !!checks.roles.length && checks.integration === 'passed' &&
    (!tools.has('proof') || checks.proof.state === 'documented') &&
    (!tools.has('replay') || (passed > 0 && passed === current.length));
  return { tools, passed, total: current.length, met };
}
