import { isTerminal, type WritingField } from './dictation-field';

/** The chats that may send by themselves after dictation, each only when the person has chosen it. */
export const dictationChats = ['private', 'team'] as const;
export type DictationChat = typeof dictationChats[number];

/**
 * The send button of the chat this field belongs to. The button names its field with `data-dictation-field` and its
 * chat with `data-dictation-send`. A chat leaves the second one out while its button would give a command.
 */
export function sendButton(field: WritingField): { chat: DictationChat; button: HTMLButtonElement } | null {
  if (!field.id || isTerminal(field)) return null;
  const button = [...document.querySelectorAll<HTMLButtonElement>('button[data-dictation-send]')].find(item =>
    item.dataset.dictationField === field.id && field.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
  const chat = dictationChats.find(name => name === button?.dataset.dictationSend);
  return button && chat ? { chat, button } : null;
}
