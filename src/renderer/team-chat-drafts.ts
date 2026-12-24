import { useEffect, useState } from 'react';
import type { TeamChatDraft, TeamChatDraftScope } from '../shared/team-project-discussion';
import { forManager } from './team-mentions';

/** Text typed this shortly before the app closes is lost. */
const PAUSE = 200;
const said = (text: string, body: string) => text.trim() === body || forManager(text) === body;

/**
 * The unsent texts of one open conversation. The main process keeps them, sealed, past closing the app.
 * The chat and the card have their own text about the same card.
 */
class ChatDrafts {
  private readonly texts = new Map<string | null, string>();
  /** Written before this conversation was opened. Such a text may have been sent already. */
  private readonly earlier = new Set<string | null>();
  private readonly writing = new Map<string | null, ReturnType<typeof setTimeout>>();

  constructor(private readonly scope: TeamChatDraftScope, private readonly inCard: boolean) {}

  async read(): Promise<void> {
    for (const { topicCardId, inCard, body } of await this.saved()) {
      if (inCard === this.inCard) { this.texts.set(topicCardId, body); this.earlier.add(topicCardId); }
    }
  }

  get(topicCardId: string | null): string { return this.texts.get(topicCardId) ?? ''; }

  set(topicCardId: string | null, body: string): void {
    if (this.get(topicCardId) === body) return;
    this.texts.set(topicCardId, body); this.earlier.delete(topicCardId);
    clearTimeout(this.writing.get(topicCardId));
    // A sent or emptied text must not come back, so that goes at once.
    if (body.trim()) this.writing.set(topicCardId, setTimeout(() => this.write(topicCardId), PAUSE));
    else this.write(topicCardId);
  }

  /** A message that was not sent from this open conversation has arrived or was discarded. Its text is no longer unsent. */
  settled(topicCardId: string | null, body: string): void {
    if (this.earlier.has(topicCardId) && said(this.get(topicCardId), body)) this.set(topicCardId, '');
    void this.saved().then(saved => {
      if (saved.some(item => item.inCard !== this.inCard && item.topicCardId === topicCardId && said(item.body, body)))
        this.save(topicCardId, !this.inCard, '');
    });
  }

  flush(): void { for (const topicCardId of [...this.writing.keys()]) this.write(topicCardId); }

  private write(topicCardId: string | null): void {
    clearTimeout(this.writing.get(topicCardId)); this.writing.delete(topicCardId);
    this.save(topicCardId, this.inCard, this.get(topicCardId));
  }

  // Without the saved texts the chat works as usual.
  private saved(): Promise<TeamChatDraft[]> {
    return typeof window.studio.teamChatDrafts === 'function' ? window.studio.teamChatDrafts(this.scope).catch(() => []) : Promise.resolve([]);
  }
  private save(topicCardId: string | null, inCard: boolean, body: string): void {
    if (typeof window.studio.saveTeamChatDraft === 'function')
      void window.studio.saveTeamChatDraft({ ...this.scope, topicCardId, inCard, body }).catch(() => undefined);
  }
}

/** Mount it once per member and project. Nothing may be written before `ready`. */
export function useTeamChatDrafts(scope: TeamChatDraftScope, inCard: boolean, wanted: boolean) {
  const [drafts] = useState(() => new ChatDrafts(scope, inCard));
  const [ready, setReady] = useState(() => typeof window.studio?.teamChatDrafts !== 'function');
  useEffect(() => {
    if (ready || !wanted) return;
    let current = true;
    void drafts.read().then(() => { if (current) setReady(true); });
    return () => { current = false; };
  }, [drafts, ready, wanted]);
  useEffect(() => () => drafts.flush(), [drafts]);
  return [drafts, ready] as const;
}
