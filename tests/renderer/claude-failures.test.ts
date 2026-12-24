import { describe, expect, it } from 'vitest';
import { chatProblemText } from '../../src/renderer/components/chat-problem';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { claudeFailures, teamClaudeFailures } from '../../src/shared/claude-failures';
import { endedWithoutAnswer, teamManagerFailures } from '../../src/shared/team-manager-failures';

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const reasons = Object.entries(claudeFailures);

describe.each(languages)('in %s', language => {
  it('says in a private conversation what to do about Claude Code', () => {
    const shown = reasons.map(([, reason]) => chatProblemText({ reason: new Error(`Error invoking remote method 'studio:call': Error: ${reason}`), agent: 'Clara' }, language));
    expect(new Set(shown).size).toBe(reasons.length);
    for (const [index, text] of shown.entries()) {
      expect(text).toContain('Claude Code');
      if (language !== 'en') expect(text).not.toContain(reasons[index]![1]);
    }
  });

  it('says in the team that the device of the owner needs it', () => {
    const general = shownFailure(language, teamManagerFailures.agent);
    const shown = Object.values(teamClaudeFailures).map(reason => shownFailure(language, reason));
    expect(new Set([general, ...shown]).size).toBe(reasons.length + 1);
    for (const text of shown) { expect(text).toContain('Claude Code'); expect(text).not.toContain('Selected team manager CLI'); }
  });
});

it('counts every one of these as an ended question', () => {
  for (const reason of Object.values(teamClaudeFailures)) expect(endedWithoutAnswer(reason)).toBe(true);
});
