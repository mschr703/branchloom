import { checkedFinishedCorrection, checkedFinishedPaths, type TeamFinishedCard } from '../shared/team-finished-card';
import { pathsInCommit } from './git-paths';
import { shareableTeamMemberPath } from './team-member-changes';
import type { TeamMemberWorkerInput } from './team-member-worker';
import { PredecessorReportError, type SeenCode } from './team-predecessor-code';
import { TeamRemoteAccessDeniedError } from './team-remote-client';
import { inCheckoutSelection } from './worktree-space';

const unavailable = () => new PredecessorReportError('Die Dateiliste der übernommenen Ergebnisse ist unvollständig. Prüfe die Git-Auswahl vor dem Start.');

/** A sparse checkout can have a clean index at the right commit but omit a whole contribution.
 * Paths remain on this device. Never widen the selected folders to make an input fit. */
export async function requireSelectedResults(input: Pick<TeamMemberWorkerInput, 'workspaceId' | 'projectId' | 'remote'>,
  cards: readonly TeamFinishedCard[], seen: ReadonlyMap<string, SeenCode>, root: string, at: string | undefined,
  selected: readonly string[], session?: { memberId: string; fingerprint: string }) {
  const { workspaceId, projectId } = input;
  const paths = new Set<string>();
  await Promise.all(cards.map(async ({ cardId, at: ended, code, git, correction, reviewed }) => {
    const included = seen.get(cardId) ?? code;
    if ((correction !== undefined || reviewed !== undefined) && (!code || code.reason !== null || !at || at !== code.commit ||
      included?.reason !== null || included.commit !== code.commit)) throw unavailable();
    if (!included?.commit || included.reason !== null) return;
    let files = git?.files;
    // Keep checking visibility and the live run even with a complete Git summary.
    if (reviewed) {
      if (correction !== undefined || git || !reviewed.id || !Number.isSafeInteger(reviewed.revision) || reviewed.revision < 2) throw unavailable();
      files = checkedFinishedPaths(reviewed.paths);
    } else if (correction !== undefined || !git || !git.committed || git.dirty || git.head !== included.commit ||
      !git.fileCount || git.files.length !== git.fileCount) {
      const current = await input.remote.memberRunForCard?.({ workspaceId, projectId, cardId }, session).catch(error => {
        if (error instanceof TeamRemoteAccessDeniedError) throw error;
        throw unavailable();
      });
      if (!current?.id || current.workspaceId !== workspaceId || current.projectId !== projectId || current.cardId !== cardId ||
        current.updatedAt !== ended || current.state !== 'succeeded' || current.exitCode !== 0 || current.stopRequestedAt !== null ||
        current.codeHidden) throw unavailable();
      if (correction !== undefined) {
        const accepted = checkedFinishedCorrection(correction, included.commit);
        if (accepted.runId !== current.id) throw unavailable();
        files = accepted.paths;
      } else {
        // Old run summaries are capped, unlike the exact manifest accepted above.
        if (!current.changedPaths?.length || current.changedPaths.length >= 100) throw unavailable();
        files = current.changedPaths;
      }
    }
    for (const file of files ?? []) {
      if (shareableTeamMemberPath(file) !== file || /[:\ufffd]/.test(file)) throw unavailable();
      if (!inCheckoutSelection(selected, file)) paths.add(file);
    }
  }));
  // A deleted file is not missing from this checkout.
  if (!paths.size) return;
  const omitted = pathsInCommit(root, at ?? 'HEAD', [...paths]);
  if (!omitted) throw unavailable();
  if (omitted.length) throw new PredecessorReportError('Die Git-Auswahl lässt Dateien der Vorgänger aus. Ergänze die benötigten Dateien vor dem Start.');
}
