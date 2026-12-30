import type { PageProblem, PreviewApproval } from '../shared/design-review';
import type { CardQaViewport } from '../shared/types';
import { cardQaFree, runCardQa } from './card-qa';
import { devEnvironmentProfile, PREVIEW_START_MS, type DevEnvironmentRunner } from './dev-environment';
import type { FinishedWork } from './finished-work';
import { verifiedCardWorktreePath } from './git-worktree';
import type { StudioStore } from './store';

const sizes = ['desktop', 'tablet', 'mobile'] as const satisfies CardQaViewport[];

/** The preview runs a command of the project. Another command, address or marker needs another yes. */
export function previewApproval(store: StudioStore, projectId: string, approved: string | null): PreviewApproval {
  const profile = devEnvironmentProfile(store, projectId);
  if (!profile) return { state: 'none', preview: null };
  return { state: !approved ? 'off' : approved === profile.fingerprint ? 'on' : 'changed',
    preview: { command: [profile.executable, ...profile.args].join(' '), fingerprint: profile.fingerprint } };
}

type Runner = Pick<DevEnvironmentRunner, 'card' | 'start' | 'stop' | 'verifyCurrentPreviewAsync'>;
type Capture = (store: StudioStore, input: Parameters<typeof runCardQa>[1]) => Promise<{ screenshotAvailable: boolean }>;

/** Calls the page of a finished card in three window sizes and keeps the pictures with the card. No model is involved. */
export class PagePictures {
  private readonly capture: Capture;
  private readonly free: (cardId: string) => boolean;
  private readonly every: number;
  private readonly startWithin: number;

  constructor(private readonly store: StudioStore, private readonly runner: Runner,
    { capture = runCardQa, free = cardQaFree, every = 250, startWithin = PREVIEW_START_MS + 5_000 }: { capture?: Capture; free?: (cardId: string) => boolean; every?: number; startWithin?: number } = {}) {
    this.capture = capture; this.free = free; this.every = every; this.startWithin = startWithin;
  }

  /** Whether pictures are wanted at all. */
  wanted(projectId: string, approved: string | null): boolean {
    return approved !== null && previewApproval(this.store, projectId, approved).state !== 'none';
  }

  /** Null when every picture is there, or none was wanted. */
  async take(work: FinishedWork, approved: string | null, signal: AbortSignal): Promise<PageProblem | null> {
    const { cardId } = work, { projectId } = this.store.card(cardId);
    if (!this.wanted(projectId, approved)) return null;
    const allowed = () => {
      signal.throwIfAborted();
      if (previewApproval(this.store, projectId, approved).state !== 'on') throw new Error('The preview changed since it was approved.');
    };
    if (previewApproval(this.store, projectId, approved).state === 'changed') return 'approval';
    // The preview only knows folders of single cards. In the project folder it would show somebody else's state.
    if (work.scope !== 'card-worktree' || !verifiedCardWorktreePath(this.store, { projectId, cardId })) return 'folder';
    let own: string | null = null, missed = false;
    try {
      const open = this.runner.card(cardId);
      const run = open?.managed && (open.state === 'ready' || open.state === 'starting') ? open : await this.runner.start(cardId, allowed);
      if (run.id !== open?.id) own = run.id;
      await this.until(() => this.runner.card(cardId)?.state !== 'starting', signal);
      for (const viewport of sizes) {
        if (signal.aborted) return null;
        await this.runner.verifyCurrentPreviewAsync(cardId, run.id);
        await this.until(() => this.free(cardId), signal);
        missed = !await this.capture(this.store, { cardId, url: run.url, viewport }).then(report => report.screenshotAvailable, () => false) || missed;
      }
      return missed ? 'preview' : null;
    } catch { return signal.aborted ? null : previewApproval(this.store, projectId, approved).state === 'changed' ? 'approval' : 'preview'; }
    finally {
      const last = own && this.runner.card(cardId);
      if (last && last.id === own && (last.state === 'starting' || last.state === 'ready'))
        try { this.runner.stop(own!); } catch { /* The preview of the card names what is left of it. */ }
    }
  }

  private async until(done: () => boolean, signal: AbortSignal): Promise<void> {
    const end = Date.now() + this.startWithin;
    while (!done() && Date.now() < end) {
      signal.throwIfAborted();
      await new Promise(resolve => setTimeout(resolve, this.every));
    }
  }
}
