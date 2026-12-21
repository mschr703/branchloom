import { studioPathNames } from '../../shared/result-models';
import type { ActivityRow, ActivitySource } from './result-activity';

/** Match one complete literal, never a prefix extracted from a URL, expression,
 * truncated path or list of alternatives. Less common names can be entered manually. */
export function reportedStudioPath(report: string): string | undefined {
  if (!report.includes('Workspace/') || report.trimEnd().endsWith('…') ||
    report.match(/workspace[./\\]/giu)?.length !== 1) return;
  const start = report.indexOf('Workspace/');
  const end = report.indexOf('\n', start);
  const line = report.slice(report.lastIndexOf('\n', start) + 1, end < 0 ? undefined : end).trim();
  const literal = /(?:^|[\s:])`(Workspace\/[^`]+)`(?:[.!。！])?$/u.exec(line)?.[1];
  const plain = /^(?:(?:(?:Roblox )?Studio(?: path|-Pfad)?|Path|Objektpfad):\s*)?(Workspace\/\S+)$/u.exec(line)?.[1];
  const path = literal ?? plain;
  if (!path || !studioPathNames(path)?.every(name => /^[\p{L}\p{M}\p{N}_ -]+$/u.test(name) && /[\p{L}\p{N}]/u.test(name))) return;
  if (/^\s*[/\\.…]/u.test(report.slice(start + path.length).replace(/^`[.!。！]?/u, ''))) return;
  return path;
}

export type StudioPathOffer = { sessionId: string; cardId: string; path: string };

/** The local feed projects the final answer separately from tool output.
 * A team transition, card title or earlier attempt must never supply a path. */
export function studioPathOffers({ snapshot, remote, projectId, feed }: ActivitySource, history: ActivityRow[],
  draftId?: string): StudioPathOffer[] {
  if (remote || snapshot?.team || snapshot?.project.id !== projectId || !feed?.evidence.length) return [];
  const sessions = new Map(snapshot.sessions?.map(session => [session.id, session]));
  const current = history.filter(({ item }) => item.source === 'local' && !item.superseded &&
    (!draftId || item.cardId === draftId));
  const seen = new Set<string>(), ambiguous = new Set<string>();
  for (const { item } of current) {
    if (seen.has(item.cardId)) ambiguous.add(item.cardId);
    seen.add(item.cardId);
  }
  return current.flatMap(({ item, report, ended }) => {
    if (!ended || item.state !== 'finished' || !item.sessionId || !report || item.canOpenCard === false ||
      ambiguous.has(item.cardId)) return [];
    const session = sessions.get(item.sessionId);
    if (!session || session.cardId !== item.cardId || session.projectId !== projectId ||
      session.state !== 'exited' || session.exitCode !== 0 || !session.endedAt || session.endedAt !== item.at ||
      (draftId && !session.worktreePath)) return [];
    const path = reportedStudioPath(report);
    if (!path) return [];
    // The projected report strips invisible controls. Don't suggest a path that
    // was changed by sanitization, or one from a different checkout.
    const receipt = feed.evidence.find(row => row.sessionId === item.sessionId);
    if (!receipt || receipt.projectId !== projectId || receipt.cardId !== item.cardId ||
      !receipt.finalMessage?.includes(path) || receipt.launch?.sessionId !== item.sessionId ||
      receipt.launch.git?.scope !== (session.worktreePath ? 'card-worktree' : 'project')) return [];
    return [{ sessionId: item.sessionId, cardId: item.cardId, path }];
  });
}
