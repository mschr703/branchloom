import { talkStore } from './talk-store';

interface Question { text: string; profile: string; error?: string }
interface State {
  outgoing?: Question;
  choosing?: boolean;
  historyProfile?: string;
}
const asking = (state?: State) => !!state?.outgoing && !state.outgoing.error;
// A window can forget an old conversation, but never evict a question that is still in flight.
const rooms = talkStore<State>({}, 24, asking);
export const hasIdeaQuestion = (key: string) => !!rooms.get(key)?.outgoing;
export const awaitingIdeaAnswer = (key: string) => asking(rooms.get(key));

/** The person may go elsewhere while the answer arrives. Deleting the conversation
 * invalidates its outstanding request, even if a new question has exactly the same text. */
export function useIdeaQuestion(key: string) {
  const state = rooms.use(key);
  function begin(text: string, profile: string, choosing: boolean) {
    if (asking(rooms.get(key))) return;
    const outgoing = { text, profile };
    rooms.change(key, { outgoing, choosing });
    const current = () => rooms.get(key)?.outgoing === outgoing;
    return {
      current,
      ready() { if (current()) rooms.change(key, { choosing: false }); },
      finish(error?: string) {
        if (!current()) return;
        rooms.change(key, error
          ? { outgoing: { ...outgoing, error }, choosing: false }
          : { outgoing: undefined, choosing: false, historyProfile: profile });
      },
    };
  }
  return {
    ...state, pending: asking(state), begin,
    onNoteSaved(nextKey: string) {
      // Only a completed local save of the same note may carry the recipient and a
      // failed question to its new revision. Never copy a pending request.
      if (!key || key === nextKey) return;
      const saved = rooms.get(key);
      if (!saved || asking(saved) || rooms.get(nextKey)?.outgoing) return;
      rooms.change(nextKey, { historyProfile: saved.historyProfile,
        ...(saved.outgoing?.error && { outgoing: saved.outgoing }) });
    },
    reset: (keepHistory = false) => rooms.change(key, { outgoing: undefined, choosing: false,
      historyProfile: keepHistory ? state.historyProfile : undefined }),
    confirmRecipient(historyProfile: string) {
      const outgoing = rooms.get(key)?.outgoing;
      rooms.change(key, { historyProfile,
        ...(outgoing?.error && { outgoing: { ...outgoing, profile: historyProfile } }) });
    },
  };
}
export type IdeaQuestion = ReturnType<typeof useIdeaQuestion>;
