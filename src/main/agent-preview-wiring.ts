import { supportsDesignDelivery } from './card-check-delivery';
import { captureBounded } from './card-qa';
import { assertSafeModelContext } from './sensitive-content';
import { openOfflineReader } from './agent-preview-offline';
import { BrowserReceipts } from './agent-preview-receipts';
import { localPreviewContext } from './agent-preview-scope';
import { PreviewControlService } from './agent-preview-service';
import type { AgentBrowserBridge } from './agent-browser-bridge';
import type { DevEnvironmentRunner } from './dev-environment';
import type { StudioStore } from './store';

export function installPreviewControls(store: StudioStore, bridge: AgentBrowserBridge | null, runner: DevEnvironmentRunner,
  live: (sessionId: string) => boolean) {
  const controls = new PreviewControlService({
    resolve: (sessionId, cardId) => process.platform !== 'win32' || !bridge || !live(sessionId) ? null :
      localPreviewContext(store.db, sessionId, cardId, (id, origin) => bridge.previewGranted(id, origin),
        agentId => supportsDesignDelivery(store.agent(agentId)), (id, previewId) => {
          const preview = runner.card(id);
          return preview?.id === previewId && preview.managed && preview.state === 'ready';
        }),
    verify: async context => {
      if (process.platform !== 'win32') throw new Error('unavailable');
      const run = await runner.verifyCurrentPreviewAsync(context.cardId, context.previewId);
      if (run.state !== 'ready' || !run.managed) throw new Error('unavailable');
      return { id: run.id, projectId: run.projectId, cardId: run.cardId, state: 'ready',
        managed: true, port: run.port, worktreePath: run.worktreePath, url: run.url };
    },
    open: (source, current, onClosed) => openOfflineReader(source, current, onClosed, captureBounded),
    checkText: text => assertSafeModelContext([{ field: 'Offline preview', text }]),
    receipts: new BrowserReceipts(store.db),
  });
  bridge?.setPreviewControls(controls);
  return controls;
}
