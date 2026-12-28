import { boardSizeText } from './board-size-language';
import { languageText, type LanguagePreference } from './language';
import { viewName, type View } from './project-views';
import { accountText } from './components/account-language';
import { agentLabels } from './components/agent-language';
import { appInfoText } from './components/app-info-language';
import { answerPauseCopy } from './components/answer-pause-language';
import { usageLimitCopy } from './components/usage-limit-language';
import { cardQuestionText } from './components/card-questions-language';
import { questionJumpCopy } from './components/QuestionJumpSetting';
import { cardTestText } from './components/card-test-language';
import { designCheckText } from './components/design-check-language';
import { deviceRunCopy } from './components/device-runs-language';
import { eventNoticeCopy } from './components/event-notice-language';
import { terminalSettingsText } from './components/terminal-settings-language';
import { sectionName, settingsSectionText } from './components/settings-section-language';
import { personalPromptText } from './components/personal-prompt-language';
import { projectSettingsCopy } from './components/project-settings-language';
import type { SettingsSection } from './components/ProjectSettingsView';
import { speechModelText } from './components/speech-model-language';
import { settingsCopy } from './components/settings-language';
import { claudeCommandPhrases } from './components/claude-commands-language';
import { gitDefaultsText } from './components/git-defaults-language';
import { performanceCopy } from './components/performance-language';
import { shortcutText } from './shortcut-language';
import { voiceText } from './voice-language';
import { settingsSearchText, settingTitles, settingWords } from './settings-search-language';

/** No project, a local folder, a local folder that serves a team, or a team project opened from its server. */
export type SettingsSource = 'none' | 'local' | 'linked' | 'shared';
/** Who notices a change: every project here, one project here, the whole team, or the signed-in person. */
export type SettingScope = 'device' | 'project' | 'team' | 'account';
export type SettingPlace = { section: SettingsSection; target?: string } | { view: View } | { account: true };
export interface SettingHit {
  id: string;
  title: string;
  go: SettingPlace;
  scope: SettingScope;
  place: string;
}
/** Settings the app itself leads to. */
export const settingTargets = { studio: '.roblox-studio-settings', commands: '.claude-command-settings' } as const;
type Title = (language: LanguagePreference) => string;
type Entry = { id: keyof typeof settingWords | 'managerEffort'; title: Title; words: Record<LanguagePreference, string>;
  go: SettingPlace; scope: SettingScope };

const own = (key: keyof typeof settingTitles): Title => language => settingTitles[key][language];
const general = (key: keyof typeof settingsCopy.de): Title => language => settingsCopy[language][key];
const project = (key: keyof typeof projectSettingsCopy.de): Title => language => projectSettingsCopy[language][key];

function entries(source: SettingsSource): Entry[] {
  const local = source === 'local' || source === 'linked';
  const w = settingWords;
  const add = (id: Entry['id'], title: Title, words: Entry['words'], scope: SettingScope, go: SettingPlace): Entry =>
    ({ id, title, words, scope, go });
  return [
    add('theme', general('theme'), w.theme, 'device', { section: 'app', target: '[aria-labelledby="app-theme-heading"]' }),
    add('boardSize', language => boardSizeText(language)('title'), w.boardSize, 'device', { section: 'board', target: '.board-size-settings' }),
    add('performance', language => performanceCopy[language].title, w.performance, 'device', { section: 'app', target: '[aria-labelledby="app-performance-heading"]' }),
    add('shortcuts', language => shortcutText(language).title, w.shortcuts, 'device', { section: 'shortcuts' }),
    add('language', language => languageText(language, 'language'), w.language, 'device', { section: 'app', target: '[aria-labelledby="app-language-heading"]' }),
    add('dictation', general('dictation'), w.dictation, 'device', { section: 'voice', target: '[aria-labelledby="app-dictation-heading"]' }),
    add('speechModel', language => speechModelText(language).title, w.speechModel, 'device', { section: 'voice', target: '.speech-models' }),
    add('talkKey', language => voiceText(language).key, w.talkKey, 'device', { section: 'voice', target: '.voice-key' }),
    add('dictationSend', language => voiceText(language).send, w.dictationSend, 'device', { section: 'voice', target: '.voice-send' }),
    add('deviceRuns', language => deviceRunCopy(language).title, w.deviceRuns, 'device', { section: 'runs', target: '.device-run-settings' }),
    add('answerPause', language => answerPauseCopy(language).title, w.answerPause, 'device', { section: 'runs', target: '.answer-pause-settings' }),
    add('codexReserve', own('codexReserve'), w.codexReserve, 'device', { section: 'runs', target: '.codex-reserve' }),
    add('limitContinue', language => usageLimitCopy(language).title, w.limitContinue, 'device', { section: 'runs', target: '.limit-continue-settings' }),
    add('askFirst', language => cardQuestionText.text(language, 'Vor dem Start nachfragen'), w.askFirst, 'device', { section: 'runs', target: '.ask-before-start-settings' }),
    add('questionJump', language => questionJumpCopy(language).title, w.questionJump, 'device', { section: 'runs', target: '.question-jump-settings' }),
    add('keepAwake', language => settingsSectionText(language)('keepAwake'), w.keepAwake, 'device', { section: 'runs', target: '.keep-awake-settings' }),
    add('diff', language => settingsSectionText(language)('diffTitle'), w.diff, 'device', { section: 'changes', target: '.diff-settings' }),
    add('terminalLook', language => `${sectionName('terminal', language)}: ${terminalSettingsText(language)('title')}`, w.terminalLook, 'device', { section: 'terminal', target: '.terminal-look-settings' }),
    add('terminalWork', language => `${sectionName('terminal', language)}: ${terminalSettingsText(language)('work')}`, w.terminalWork, 'device', { section: 'terminal', target: '.terminal-work-settings' }),
    ...source === 'none' ? [] : [add('prompts', language => personalPromptText(language)('library'), w.prompts, 'device', { section: 'prompts', target: '.prompt-settings' })],
    ...local ? [
      add('codexRights', project('codexRights'), w.codexRights, 'project', { section: 'rights', target: '.project-agent-rights' }),
      add('claudeCommands', language => claudeCommandPhrases.speak(language)('Claude Code in automatischen Läufen'), w.claudeCommands, 'project', { section: 'rights', target: settingTargets.commands }),
      add('robloxStudio', () => 'Roblox Studio', w.robloxStudio, 'device', { section: 'rights', target: settingTargets.studio }),
      add('reviewRoute', language => `${projectSettingsCopy[language].directRuns}: ${projectSettingsCopy[language].reviewTarget}`, w.reviewRoute, 'project', { section: 'checks', target: '.project-direct-review-route' }),
      add('cardTest', language => `${cardTestText.text(language, 'Test nach der Arbeit')}: ${cardTestText.text(language, 'Testbefehl')}`, w.cardTest, 'project', { section: 'checks', target: '.card-test-settings' }),
      add('designCheck', language => designCheckText.text(language, 'Designprüfung'), w.designCheck, 'project', { section: 'checks', target: '.project-design-check' }),
      add('git', language => gitDefaultsText(language)('title'), w.git, 'project', { section: 'git', target: '.project-git-defaults' }),
      add('agents', own('agents'), w.agents, 'device', { view: 'agents' }),
      add('metadata', language => agentLabels(language)('metadataRights'), w.metadata, 'project', { view: 'agents' }),
      add('workflows', own('workflows'), w.workflows, 'project', { section: 'workflows' }),
      add('effort', own('effort'), w.effort, 'project', { view: 'board' }),
      add('columns', own('columns'), w.columns, source === 'linked' ? 'team' : 'project', { view: 'board' }),
      add('browser', project('browserTitle'), w.browser, 'project', { section: 'browser', target: '.agent-browser-settings' }),
      add('guestLink', project('shareBoard'), w.guestLink, 'project', { section: 'team', target: '.team-board-share' }),
      add('members', general('teamTitle'), w.members, 'team', { view: 'team' }),
    ] : source === 'shared' ? [
      add('designCheck', language => designCheckText.text(language, 'Designprüfung'), w.designCheck, 'device', { section: 'checks', target: '.project-design-check' }),
      add('cardTest', language => cardTestText.text(language, 'Testprüfung'), w.cardTest, 'device', { section: 'checks', target: '.card-test-settings' }),
      add('members', general('teamTitle'), w.members, 'team', { section: 'team' }),
      add('teamManager', general('agentsTitle'), w.teamManager, 'team', { section: 'agents' }),
      add('claudeCommands', language => claudeCommandPhrases.speak(language)('Claude Code in automatischen Läufen'), w.claudeCommands, 'device', { section: 'agents', target: settingTargets.commands }),
      add('robloxStudio', () => 'Roblox Studio', w.robloxStudio, 'device', { section: 'agents', target: settingTargets.studio }),
      add('managerEffort', own('managerEffort'), w.effort, 'project', { view: 'agents' }),
      add('teamWorkflows', general('workflowsTitle'), w.teamWorkflows, 'team', { section: 'workflows' }),
      add('columns', own('columns'), w.columns, 'team', { view: 'board' }),
    ] : [],
    add('notifications', own('notifications'), w.notifications, 'device', { section: 'notices', target: '.notification-kinds' }),
    add('sounds', language => eventNoticeCopy[language].heading, w.sounds, 'device', { section: 'notices', target: '.event-notice-settings' }),
    add('version', own('version'), w.version, 'device', { section: 'updates', target: '.release-build-info' }),
    add('help', language => appInfoText(language)('help'), w.help, 'device', { section: 'updates', target: '.app-info-help' }),
    add('storage', language => appInfoText(language)('storage'), w.storage, 'device', { section: 'updates', target: '.app-info-storage' }),
    add('license', language => appInfoText(language)('license'), w.license, 'device', { section: 'updates', target: '.app-info-license' }),
    add('account', own('account'), w.account, 'account', { account: true }),
  ];
}

function normalize(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[-_’']/g, '');
}
const wordsOf = (value: string) => normalize(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A word may be cut short while typing. Inside a word only longer terms count, except in Chinese. */
function rank(term: string, words: string[], start: number, inside: number): number {
  if (words.some(word => word.startsWith(term))) return start;
  const loose = term.length >= 5 || /\p{Script=Han}/u.test(term);
  return loose && words.some(word => word.includes(term)) ? inside : 0;
}

export function findSettings(query: string, source: SettingsSource, language: LanguagePreference): SettingHit[] {
  const terms = wordsOf(query.slice(0, 200));
  if (!terms.length) return [];
  const text = settingsSearchText(language);
  const hits: Array<{ hit: SettingHit; score: number }> = [];
  const consider = (hit: SettingHit, english: string, words: Record<LanguagePreference, string>) => {
    const title = wordsOf(hit.title);
    const synonyms = wordsOf([english, words[language], words.en].join(' '));
    const where = wordsOf(hit.place + ' ' + text(hit.scope));
    const scores = terms.map(term => Math.max(rank(term, title, title[0]?.startsWith(term) ? 6 : 5, 4),
      rank(term, synonyms, 3, 2), rank(term, where, 1, 1)));
    if (scores.every(Boolean)) hits.push({ hit, score: scores.reduce((sum, score) => sum + score, 0) });
  };
  for (const { id, title, words, scope, go } of entries(source)) {
    const place = 'section' in go ? sectionName(go.section, language)
      : 'view' in go ? viewName(go.view, language)
        : accountText(language)('profileTeams');
    consider({ id, title: title(language), scope, go, place }, title('en'), words);
  }
  return hits.sort((left, right) => right.score - left.score).map(({ hit }) => hit);
}
