import { describe, expect, it } from 'vitest';
import { managerReplyLabel } from '../../src/renderer/components/manager-reply-language';
import { projectChatText } from '../../src/renderer/components/project-chat-language';
import { teamPeopleText } from '../../src/renderer/components/team-people-language';

/** What holds a card back, and how its last agent run went. */
const HELD = { de: /worauf (?:sie|die Karten) warten.*letzter Agentenlauf/u, en: /what (?:they|the cards) are waiting for.*last agent run/u, fr: /attendent.*dernière exécution/u, 'zh-CN': /等待.*最近一次智能体运行/u, ru: /ожидают.*последн\S+ запуск/u } as const;

describe.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('what the manager receives, before a person asks (%s)', language => {
  it.each([['own project', () => projectChatText[language].disclosureText],
    ['team question with descriptions', () => managerReplyLabel(language)('describedPrivacy')],
    ['team question without descriptions', () => teamPeopleText[language].privacy]] as const)('names what cards wait for and their last run: %s', (_where, text) => {
    expect(text()).toMatch(HELD[language]);
  });
});
