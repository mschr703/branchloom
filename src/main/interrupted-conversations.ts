import { recordedCodexConversation, type CodexRun } from './codex-conversation-record';
import type { StudioStore } from './store';

/**
 * After a restart an interactive Codex run would lose its conversation, because the terminal never names it.
 * The CLI's own record can prove it. Only then the person is offered to continue exactly this one. Nothing is started.
 */
export async function linkInterruptedConversations(store: StudioStore, lookup: (run: CodexRun) => Promise<string | null> = recordedCodexConversation): Promise<void> {
  const lost = store.db.prepare(`SELECT s.id, p.cwd, s.started_at AS startedAt, s.interrupted_at AS until
    FROM sessions s JOIN agents a ON a.id = s.agent_id JOIN session_processes p ON p.session_id = s.id
    WHERE a.kind = 'codex' AND s.codex_ephemeral = 0 AND s.codex_thread_id IS NULL
      AND s.interrupted_at IS NOT NULL AND s.interruption_reviewed_at IS NULL
    ORDER BY s.interrupted_at DESC LIMIT 100`).all() as Array<CodexRun & { id: string }>;
  for (const { id, ...run } of lost) {
    // The person may have opened another Codex session in the same folder while this one never got a turn.
    const conversation = await lookup({ ...run, beganWithin: 60_000 });
    if (!store.db.open) return;
    if (conversation) store.db.prepare("UPDATE sessions SET codex_thread_id = ? WHERE id = ? AND codex_thread_id IS NULL AND state = 'failed'").run(conversation, id);
  }
}
