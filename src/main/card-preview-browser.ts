import type { CardDevEnvironment } from '../shared/dev-environment';
import type { StudioBrowser } from './browser';
import type { CardPreviewPorts } from './browser-sessions';
import type { DevEnvironmentRunner } from './dev-environment';
import type { StudioStore } from './store';

/** Reads the running previews anew on every question. Ports change hands while a page is still open. */
export function cardPreviewPorts(store: StudioStore, runner: Pick<DevEnvironmentRunner, 'card'>): Omit<CardPreviewPorts, 'visited'> {
  return {
    isCurrent: (cardId, runId) => store.db.prepare("SELECT 1 FROM dev_environment_runs WHERE id = ? AND card_id = ? AND state = 'ready'").get(runId, cardId) !== undefined,
    cardOn: port => {
      const row = store.db.prepare("SELECT card_id FROM dev_environment_runs WHERE port = ? AND state IN ('starting', 'ready')").get(port) as { card_id: string } | undefined;
      // A run left behind by a crash still says ready until somebody asks for its process.
      const run = row && runner.card(row.card_id);
      return run?.state === 'starting' || run?.state === 'ready' ? run.cardId : null;
    },
  };
}

/** The view names a card and the run it showed. Address, project and title come from here. */
export async function openCardPreview(store: StudioStore, runner: Pick<DevEnvironmentRunner, 'verifyCurrentPreviewAsync'>, browser: Pick<StudioBrowser, 'openCard'> | null,
  input: { cardId: string; expectedRunId: string }): Promise<CardDevEnvironment> {
  if (!browser) throw new Error('Die Webvorschau ist nicht verfügbar.');
  const run = await runner.verifyCurrentPreviewAsync(input.cardId, input.expectedRunId);
  await browser.openCard({ kind: 'project', projectId: run.projectId }, { cardId: run.cardId, runId: run.id, title: store.card(run.cardId).title, url: run.url });
  return run;
}
