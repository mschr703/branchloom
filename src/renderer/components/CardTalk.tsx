import { useEffect, useState } from 'react';
import { confirmsCardMessage, type CardConversation, type SendCardMessageInput } from '../../shared/card-conversation';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { CardWorkThread } from './CardWorkThread';

type Draft = { text: string; binding?: string };
/** Closing a card must not lose a half-written message. Nothing of it is saved. */
const drafts = new Map<string, Draft>();

/** Writing on with Claude Code on its own card. It shows up as soon as there is a conversation, and `onShown` says so. */
export function CardTalk({ snapshot, card, refresh, onShown }: { snapshot: ProjectSnapshot; card: Card; refresh: () => Promise<void>; onShown: (shown: boolean) => void }) {
  const [draft, setDraft] = useState<Draft>(() => drafts.get(card.id) ?? { text: '' });
  const [sending, setSending] = useState(false);
  const [data, setData] = useState<CardConversation>();
  const shown = data?.cardId === card.id && !!data.sessionId && data.access !== 'terminal'
    && snapshot.agents.some(agent => agent.id === data.agentId && agent.kind === 'claude')
    && (data.remembers || data.route === 'wait' || !!data.waiting || data.turns.length > 0 ||
      data.route === 'blocked' && snapshot.sessions.some(s => s.id === data.sessionId && s.cardId === card.id && s.state === 'running'));
  useEffect(() => { onShown(shown); return () => onShown(false); }, [shown]);
  function write(text: string, binding?: string) {
    if (text) drafts.set(card.id, { text, binding }); else drafts.delete(card.id);
    setDraft({ text, binding });
  }
  async function send(input: SendCardMessageInput) {
    setSending(true);
    try {
      const result = await window.studio.sendCardMessage(input);
      if (!confirmsCardMessage(input, result)) throw Error();
      write('');
      void refresh().catch(() => undefined);
      return result;
    } finally { setSending(false); }
  }
  return <div hidden={!shown}>
    <CardWorkThread onCardItself onData={setData} snapshot={snapshot} card={card} draft={draft.text} binding={draft.binding} onText={write} onSend={send} submitting={sending} refresh={refresh} />
  </div>;
}
