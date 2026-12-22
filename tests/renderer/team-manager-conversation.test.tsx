// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import { TeamManagerReplyItem } from '../../src/renderer/components/TeamManagerReplyItem';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const card = { id: 'aaaaaaaa-0000-4000-8000-000000000001', title: 'Steg', column: 'Geplant', updatedAt: '2026-11-28T10:00:00.000Z' };
const show = async (change: Partial<TeamManagerReply>, language: LanguagePreference = 'de') => {
  const reply: TeamManagerReply = { id: 'reply', projectId: 'project', mutationId: 'asked', sourceMessageId: 'question',
    sourceCreatedAt: '2026-11-29T05:00:00.000Z', topicCardId: null, question: 'Wie funktioniert ein Inventar?',
    body: 'Allgemein speichert es Gegenstände.', citedMessageIds: ['question'], citedCards: [], agentId: 'agent', agentName: 'Mira',
    createdAt: '2026-11-29T05:01:00.000Z', ...change };
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><ul>
    <TeamManagerReplyItem reply={reply} visibleMessageIds={new Set(['question'])} onOpenSource={vi.fn()} onLoadSource={vi.fn()} />
  </ul></UiLanguageContext.Provider>));
  return host.querySelector('.team-manager-reply-evidence')!.textContent!;
};

it('marks a shared answer that no project card backs in the language of the reader', async () => {
  expect(await show({})).toContain('Keine Karte belegt diese Antwort');
  expect(await show({}, 'en')).toContain('No card backs this reply');
  expect(await show({ citedCards: [card] })).not.toContain('Keine Karte belegt');
});

it('says nothing about cards when the reader cannot know them', async () => {
  // An older host does not report cards, and a protected answer does not reveal whether it has any.
  expect(await show({ citedCards: undefined })).not.toContain('Keine Karte belegt');
  expect(await show({ usesDescriptions: true, restricted: true })).not.toContain('Keine Karte belegt');
});
