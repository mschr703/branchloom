import { resolveAgentLauncher } from '../../src/main/agent-launcher';

const { JARVIS_STUDIO_LIVE_CODEX: codex, JARVIS_STUDIO_LIVE_CLAUDE: claude } = process.env;
/** The real program that a person lets a test ask with their own account. Without their word, no test starts one. */
export const live = claude === '1' ? 'claude' as const : codex === '1' ? 'codex' as const : null;

/** Profiles name the program, as they do in the app. */
export function liveCommand() {
  if (claude === codex) throw new Error('Choose one of the two programs.');
  if (!resolveAgentLauncher(live!)) throw new Error(`The ${live} CLI was not found.`);
  return live!;
}
